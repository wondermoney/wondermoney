import { amountToUse, isBelowSmallestAmount, roundDownToCurrency, roundToCurrency, roundUpToCurrency, smallestAmount } from '@wondermoney/shared/budget-recurrence'
import type { Contribution } from '@wondermoney/shared/goal-contribution'
import type { TFunction } from 'i18next'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, View, type ViewInstance } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Badge } from '@/components/ui/badge'
import { BoxedInput } from '@/components/ui/boxed-input'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { DateField } from '@/components/ui/date-field'
import { DateBlock } from '@/components/ui/date-block'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { Icon, type IconName } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { LeadProgress } from '@/components/ui/lead-progress'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { ObjectHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useMessageInView, useRefusal } from '@/components/ui/scroll-into-view'
import { Divider, Section } from '@/components/ui/section'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useReadingNote } from '@/components/ui/use-reading-note'
import { labelValue } from '@/lib/formatters/label-value'
import { ApiError } from '@/lib/api/errors'
import { formatNumberInput } from '@/lib/formatters/decimal-input'
import { formatMoneyForDisplay, useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { GoalActivityViewModel, GoalDetailViewModel } from './goal-detail-view-model'
import { buildGoalMetadataChanges } from './goal-detail-view-model'
import { tomorrow } from './goal-date'
import { GoalPriorityField } from './goal-priority-field'
import { goalMetadataWriteSchema, parseDebtInput, parseGoalTargetDate, parseLocalizedGoalMoney, type GoalMetadataWrite, type HeldInBudgetDto } from './goals-contract'
import { formatGoalDate, goalStatusTone } from './goals-screen'
import { goalProgressLabelKey } from './goals-view-model'
import { HeldInBudget } from './held-in-budget'
import { classifyGoalWriteFailure, type GoalWriteFailure } from './use-goal-mutations'


export type GoalDetailData = Readonly<{
  goal: GoalDetailViewModel
  activities: readonly GoalActivityViewModel[]
  totalActivities: number
}>

export type GoalAccountOption = Readonly<{ accountId: number; name: string | null }>
export type GoalAccountContextState = Readonly<{
  status: 'loading' | 'loaded' | 'error' | 'invalid-response'
  accounts: readonly GoalAccountOption[]
}>

type LoadedState = Readonly<{
  data: GoalDetailData
  refreshing?: boolean
  activityStatus: 'loading' | 'error' | 'loaded'
  hasMore: boolean
  loadingMore?: boolean
  loadMoreError?: boolean
}>

export type GoalDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'not-found' }
  | { status: 'invalid-id' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | ({ status: 'loaded' | 'refresh-error' } & LoadedState)

export type GoalDetailScreenProps = Readonly<{
  state: GoalDetailViewState
  /** The goal's details are open for editing and differ from what is saved. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRefresh: () => void | Promise<void>
  onRetryActivity?: () => void | Promise<void>
  onLoadMore: () => void | Promise<unknown>
  onLogout: () => void | Promise<void>
  accountContext: GoalAccountContextState
  onRetryAccounts?: () => void | Promise<void>
  mutationPending: boolean
  goalWriteUnknown: boolean
  isGoalWriteBlocked: () => boolean
  onSaveMetadata: (value: GoalMetadataWrite) => Promise<void>
  onLinkAccount: (accountId: number) => Promise<void>
  onUnlinkAccount: (accountId: number) => Promise<void>
  /** Gives the goal back what it paid toward a transaction. */
  onUndoFunding: (fundingId: number) => Promise<void>
  /** What can be assigned in the goal's currency; `null` when the check could not say. */
  assignable?: { amount: number; exchangeRateMissing: boolean; heldInBudget?: HeldInBudgetDto | null } | null
  onCheckAvailable?: () => void
  /** Whether the server takes a note with an amount. */
  takesNote?: boolean
  onAssign: (amount: number, note?: string) => Promise<void>
  onMoveOut: (amount: number, note?: string) => Promise<void>
  onArchive: () => Promise<void>
}>

export function GoalDetailScreen(props: GoalDetailScreenProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const { state, onBack, onRefresh, onLogout } = props

  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <LoadingState label={t('goalDetail.loading')} onBack={onBack} />
  if (state.status === 'error' || state.status === 'not-found' || state.status === 'invalid-id' || state.status === 'invalid-response') {
    return <FailureState state={state.status} onBack={onBack} onRetry={onRefresh} onLogout={onLogout} />
  }

  return <LoadedGoalDetail {...props} state={state} locale={locale} />
}

type ReserveAction = 'assign' | 'move-out'
type ReserveFailure = 'limit' | GoalWriteFailure | 'validation' | 'insufficient-reserve' | 'not-available' | 'no-rate'
type OpenSheet = null | 'assign' | 'move-out' | 'edit' | 'manage'

/**
 * Web's goal detail (`goals/[goalKey]/goal-detail-client.tsx`) at phone width, in the calm
 * structure: "← Goals"; the goal's mark, name, status chip and description with "Manage goal"
 * as the title row's ⋮; Available as the headline figure with how the goal is doing as its
 * status line; Target amount, Progress and Target date over the progress bar; Assign money and
 * Move money out as the one control row; then Monthly contribution (or the payoff plan for a
 * debt), Activity, and Linked account as open sections. Web's dialogs are sheets here.
 */
function LoadedGoalDetail({ state, locale, onDirtyChange, onBack, onRefresh, onRetryActivity = onRefresh, onLoadMore, accountContext, onRetryAccounts, mutationPending, goalWriteUnknown, isGoalWriteBlocked, onSaveMetadata, onLinkAccount, onUnlinkAccount, onUndoFunding, assignable, onCheckAvailable, takesNote, onAssign, onMoveOut, onArchive }: GoalDetailScreenProps & { state: Extract<GoalDetailViewState, { status: 'loaded' | 'refresh-error' }>; locale: string }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const { goal } = state.data
  const mutationDisabled = mutationPending || goalWriteUnknown
  const [sheet, setSheet] = useState<OpenSheet>(null)
  const [metadataDirty, setMetadataDirty] = useState(false)
  const [reserveDirty, setReserveDirty] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [archiveFailure, setArchiveFailure, archiveTurn] = useRefusal<GoalWriteFailure>()
  const money = (value: number) => formatMoney(value, { locale, currency: goal.currencyCode })

  useReportDirty(metadataDirty || reserveDirty, onDirtyChange)
  const closeEditor = useDiscardOnClose({ dirty: metadataDirty, busy: mutationPending, copy: 'goalDetail.editor', onClose: () => setSheet(null) })
  const closeReserve = useDiscardOnClose({ dirty: reserveDirty, busy: mutationPending, onClose: () => setSheet(null) })

  const archive = () => {
    setSheet(null)
    if (mutationDisabled || isGoalWriteBlocked()) return
    if (goal.availableAmount > 0) {
      Alert.alert(t('goalDetail.archive.balanceTitle'), t('goalDetail.archive.balanceMessage'))
      return
    }
    Alert.alert(t('goalDetail.archive.confirmTitle'), t('goalDetail.archive.confirmMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('goalDetail.archive.confirm'),
        style: 'destructive',
        onPress: () => {
          setArchiveFailure(null)
          void onArchive().catch((error) => setArchiveFailure(classifyGoalWriteFailure(error)))
        },
      },
    ])
  }

  const progress = goal.displayProgress
  const progressLabel = progress === null ? '—' : formatPercent(progress, locale)

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}
      >
        <View style={styles.page}>
          <View style={styles.header}>
            <BackControl fallback="/goals" label={t('goalDetail.back')} onPress={onBack} disabled={mutationPending} />
            {state.status === 'refresh-error' ? <Notice title={t('goalDetail.stale')} /> : null}
            {goalWriteUnknown ? <Notice tone="warning" title={t('goalDetail.reserve.unknown')} /> : null}
            <ObjectHeader
              action={goal.editable ? (
                <IconButton
                  accessibilityLabel={mutationPending ? t('goalDetail.archive.archiving') : t('goalDetail.manage')}
                  disabled={mutationDisabled}
                  icon="more-vertical"
                  onPress={() => setSheet('manage')}
                  style={styles.overflow}
                />
              ) : undefined}
              // Active is the ordinary state; only the others are named.
              badge={goal.lifecycleStatus === 'active' ? undefined : <Badge label={t(`goals.status.${goal.lifecycleStatus}`)} tone={goalStatusTone(goal.lifecycleStatus)} />}
              descriptor={goal.description ?? undefined}
              leading={<EntityMark glyph={goal.isDebt ? 'hand-coins' : 'target'} />}
              title={goal.name}
            />
            {announcement ? <Text accessibilityLiveRegion="polite" tone="success" variant="meta">{announcement}</Text> : null}
            {archiveFailure ? <Notice key={archiveTurn} scrollIntoView tone="destructive" title={t(`goalDetail.writeFailures.${archiveFailure}`)} /> : null}
          </View>

          <View style={styles.figureBlock}>
            <HeadlineFigure
              currency={goal.currencyCode}
              label={t('goals.available')}
              labelBelow
              locale={locale}
              status={progressStatus(goal, t)}
              value={roundDownToCurrency(goal.availableAmount, goal.currencyCode)}
            />
            <LeadStats>
              <LeadStat label={t('goalDetail.targetAmount')} text={money(goal.targetAmount)} />
              {goal.targetDate ? <LeadStat label={t('goalDetail.targetDateLabel')} text={formatGoalDate(goal.targetDate, locale, 'UTC')} /> : null}
            </LeadStats>
            <LeadProgress start={labelValue(t('goalDetail.progress'), progressLabel, locale)} testID="goal-detail-progress-fill" value={progress ?? 0} />
            {goal.editable ? (
              <View style={styles.actionRow}>
                <Button disabled={mutationDisabled} label={t('goalDetail.assignMoney')} onPress={() => { onCheckAvailable?.(); setSheet('assign') }} style={styles.flex} />
                <Button disabled={mutationDisabled || goal.availableAmount <= 0} label={t('goalDetail.moveMoneyOut')} onPress={() => setSheet('move-out')} style={styles.flex} variant="secondary" />
              </View>
            ) : null}
          </View>

          {goal.isDebt && goal.debtProjection ? (
            <DebtPayoffSection goal={goal} locale={locale} money={money} />
          ) : (
            <Section title={t('goalDetail.monthlyContribution')} variant="open">
              <LeadStats>
                <LeadStat label={t('goalDetail.assignedThisMonth')} text={money(roundDownToCurrency(goal.assignedThisMonth, goal.currencyCode))} />
                <LeadStat label={t('goalDetail.neededThisMonth')} text={goal.requiredMonthlyContribution === null ? '—' : money(roundUpToCurrency(goal.requiredMonthlyContribution, goal.currencyCode))} />
                <LeadStat label={t('goalDetail.shortBy')} text={goal.monthlyShortfall === null ? '—' : money(goal.monthlyShortfall)} />
                {/* Mobile-only figures web leaves off this page, kept after web's three. */}
                <LeadStat label={t('goals.remaining')} text={money(roundUpToCurrency(goal.remainingToTarget, goal.currencyCode))} />
                <LeadStat label={t('goals.spent')} text={money(goal.spentAmount)} />
              </LeadStats>
              <Text tone="muted" variant="meta">{t('goalDetail.budgetExplainer')}</Text>
            </Section>
          )}

          <ActivitySection state={state} locale={locale} disabled={mutationDisabled} isGoalWriteBlocked={isGoalWriteBlocked} onLoadMore={onLoadMore} onRetry={onRetryActivity} onUndoFunding={goal.editable ? onUndoFunding : undefined} />

          <Section title={t('goalDetail.linkedAccount')} variant="open">
            <Text tone="muted" variant="meta">{t('goalDetail.accountContextNote')}</Text>
            {goal.editable ? (
              <AccountContextEditor goal={goal} state={accountContext} pending={mutationPending} disabled={mutationDisabled} isGoalWriteBlocked={isGoalWriteBlocked} onLink={onLinkAccount} onUnlink={onUnlinkAccount} onRetry={onRetryAccounts} />
            ) : (
              <Text variant="meta">
                {goal.linkedAccounts.length > 0
                  ? goal.linkedAccounts.map(({ name }) => name ?? t('goals.unnamedAccount')).join(', ')
                  : t('goals.noLinkedAccounts')}
              </Text>
            )}
          </Section>
        </View>
      </FormScrollView>

      {/* One that is open stays, whoever may change the goal now: the refused save says why. */}
      {goal.editable || sheet !== null ? (
        <>
          <Sheet closeLabel={t('common.cancel')} visible={sheet === 'assign' || sheet === 'move-out'} onClose={() => void closeReserve()} title={t(sheet === 'move-out' ? 'goalDetail.moveOutTitle' : 'goalDetail.assignTitle')}>
            {sheet === 'assign' || sheet === 'move-out' ? (
              <ReserveEditor
                action={sheet}
                assignable={assignable}
                onCheckAvailable={onCheckAvailable}
                goal={goal}
                takesNote={takesNote}
                locale={locale}
                pending={mutationPending}
                disabled={mutationDisabled}
                isGoalWriteBlocked={isGoalWriteBlocked}
                onWrite={sheet === 'assign' ? onAssign : onMoveOut}
                onCancel={() => void closeReserve()}
                onDirtyChange={setReserveDirty}
                onSuccess={(message) => { setAnnouncement(message); setSheet(null) }}
              />
            ) : null}
          </Sheet>
          <Sheet closeLabel={t('common.cancel')} visible={sheet === 'edit'} onClose={() => void closeEditor()} title={t('goalDetail.editTitle')}>
            {sheet === 'edit' ? (
              <MetadataEditor
                key={goal.id}
                goal={goal}
                pending={mutationPending}
                disabled={mutationDisabled}
                onSave={async (value) => { await onSaveMetadata(value); setSheet(null) }}
                onDirtyChange={setMetadataDirty}
                onCancel={() => void closeEditor()}
              />
            ) : null}
          </Sheet>
          <Sheet closeLabel={t('common.cancel')} visible={sheet === 'manage'} onClose={() => setSheet(null)} title={t('goalDetail.manage')}>
            <View>
              <MenuItem icon="pencil" label={t('goalDetail.edit')} onPress={() => setSheet('edit')} disabled={mutationDisabled} />
              <Divider />
              <MenuItem destructive label={t('goalDetail.archive.action')} onPress={archive} disabled={mutationDisabled} />
            </View>
          </Sheet>
        </>
      ) : null}
    </SafeAreaView>
  )
}

/** How the goal is doing, as the figure's status line: only where it says more than the chip. */
function progressStatus({ debtProjection, status }: GoalDetailViewModel, t: (key: string) => string): { label: string; tone: 'success' | 'warning' } | undefined {
  if (status === 'on-track' || status === 'funded') return { label: t(`goals.status.${status}`), tone: 'success' }
  if (status === 'behind') return { label: t(goalProgressLabelKey(status, debtProjection)), tone: 'warning' }
  return undefined
}

function formatPercent(value: number, locale: string) {
  return formatNumber(value / 100, locale, { style: 'percent' })
}

function formatMonths(months: number, t: TFunction) {
  const years = Math.floor(months / 12)
  const remaining = months % 12
  const parts: string[] = []
  if (years > 0) parts.push(t('goals.debtStrategy.years', { count: years }))
  if (remaining > 0 || years === 0) parts.push(t('goals.debtStrategy.months', { count: remaining }))
  return parts.join(' ')
}

/** Web `DebtPayoffPanel`: the payoff plan's four figures (the balance chart is web-only for now). */
function DebtPayoffSection({ goal, locale, money }: { goal: GoalDetailViewModel; locale: string; money: (value: number) => string }) {
  const { t } = useTranslation()
  const projection = goal.debtProjection!
  const apr = goal.annualInterestRateBps === null
    ? undefined
    : `${formatNumber(goal.annualInterestRateBps / 10000, locale, { style: 'percent', maximumFractionDigits: 2 })} ${t('goalDetail.apr')}`
  return (
    <Section aside={apr} title={t('goalDetail.payoffPlan')} variant="open">
      {!projection.paysOff ? <Notice tone="destructive" title={t('goalDetail.neverPaysOffHint')} /> : null}
      <LeadStats>
        <LeadStat label={t('goalDetail.payoffDate')} text={projection.paysOff && projection.payoffDate ? formatGoalDate(projection.payoffDate, locale, 'UTC') : t('goalDetail.never')} />
        <LeadStat label={t('goals.debtStrategy.timeToPayoff')} text={projection.paysOff && projection.months !== null ? formatMonths(projection.months, t) : '—'} />
        <LeadStat label={t('goals.debtStrategy.totalInterest')} text={projection.paysOff ? money(projection.totalInterest) : '—'} />
        <LeadStat label={t('goalDetail.monthlyPayment')} text={money(projection.monthlyPayment)} />
      </LeadStats>
    </Section>
  )
}

function classifyReserveFailure(error: unknown, action: ReserveAction): ReserveFailure {
  if (error instanceof ApiError && error.code === 'http' && error.status === 400) {
    if (error.serverCode === 'goal_amount_not_available') return 'not-available'
    if (error.serverCode === 'goal_exchange_rate_missing') return 'no-rate'
    // Older servers give no reason, and the amount was already checked here.
    return action === 'move-out' ? 'insufficient-reserve' : 'refused'
  }
  return classifyGoalWriteFailure(error)
}

/** What the API takes, once the spaces around the note are gone. */
const NOTE_MAX_LENGTH = 200

export function ReserveEditor({ action, goal, assignable, onCheckAvailable, locale, pending, disabled, isGoalWriteBlocked, onWrite, onCancel, onDirtyChange, onSuccess, review, heldInBudget, takesNote = false }: {
  action: ReserveAction
  goal: Pick<GoalDetailViewModel, 'name' | 'currencyCode'> & { availableAmount?: number }
  assignable?: GoalDetailScreenProps['assignable']
  onCheckAvailable?: () => void
  review?: Contribution
  /** With `review`: what budget categories hold of its available amount. */
  heldInBudget?: HeldInBudgetDto | null
  takesNote?: boolean
  locale: string
  pending: boolean
  disabled: boolean
  isGoalWriteBlocked: GoalDetailScreenProps['isGoalWriteBlocked']
  onWrite: GoalDetailScreenProps['onAssign']
  onCancel: () => void
  /** A note was written. An amount alone is quickly typed again, so it is nothing to ask about. */
  onDirtyChange: (dirty: boolean) => void
  onSuccess: (announcement: string) => void
}) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const available = review?.available ?? (action === 'assign' ? assignable?.amount : undefined)
  // Without an amount to check against, the API still refuses too much.
  const checkFailed = action === 'assign' && !review && assignable === null
  const checking = action === 'assign' && !review && !!onCheckAvailable && assignable === undefined
  const [amountInput, setAmountInput] = useState(() => review ? formatNumberInput(review.amount, locale) : '')
  // `null` until the field is opened, so that an amount alone stays as quick as it was.
  const [note, setNote] = useState<string | null>(null)
  // Kept as typed and refused, never cut: a pasted note would lose its end unseen.
  const noteLength = note?.trim().length ?? 0
  const noteError = noteLength > NOTE_MAX_LENGTH ? t('goalDetail.reserve.note.tooLong', { max: NOTE_MAX_LENGTH, length: noteLength }) : undefined
  // The currency's smallest amount is nobody's figure, so privacy mode leaves it readable.
  const smallestUnit = formatMoneyForDisplay(smallestAmount(goal.currencyCode), { locale, currency: goal.currencyCode }, false)
  // What a conversion leaves can be too little to show or type, yet a goal is archived only when empty.
  const rest = action === 'move-out' && !review && isBelowSmallestAmount(goal.availableAmount ?? 0, goal.currencyCode) ? goal.availableAmount! : null
  const restBelow = formatMoney(smallestAmount(goal.currencyCode), { locale, currency: goal.currencyCode })
  const alertOpen = useRef(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const [confirming, setConfirming] = useState(false)
  const [writing, setWriting] = useState(false)
  const [failure, setFailure, turn] = useRefusal<ReserveFailure>()
  // Locked, the amount may already be there.
  useReportDirty(!disabled && noteLength > 0, onDirtyChange)

  const requestConfirmation = () => {
    if (disabled || checking || confirming || alertOpen.current) return
    if (rest !== null) {
      confirmWrite(rest, t('goalDetail.reserve.rest.message', { amount: restBelow, goal: goal.name }), t('goalDetail.reserve.rest.success', { goal: goal.name }))
      return
    }
    const typed = parseLocalizedGoalMoney(amountInput, locale)
    if (typed === null) { setFailure('validation'); return }
    const limit = review ? review.amount : action === 'move-out' ? goal.availableAmount ?? 0 : available ?? null
    if (limit !== null && typed > limit) { setFailure(review ? 'limit' : action === 'assign' ? 'not-available' : 'insufficient-reserve'); return }
    // Without a limit here, the API checks it.
    const amount = amountToUse(typed, limit ?? 0, goal.currencyCode)
    if (amount === null) { setFailure('validation'); return }
    const named = { amount: formatMoney(roundDownToCurrency(typed, goal.currencyCode), { locale, currency: goal.currencyCode }), goal: goal.name }
    confirmWrite(amount, t(`goalDetail.reserve.confirm.${action}.message`, named), t(`goalDetail.reserve.success.${action}`, named))
  }

  const confirmWrite = (amount: number, message: string, announcement: string) => {
    const frozen = { action, amount, note: note?.trim() || undefined }
    alertOpen.current = true
    const cancel = () => { alertOpen.current = false; setConfirming(false) }
    setFailure(null)
    setConfirming(true)
    Alert.alert(
      t(`goalDetail.reserve.confirm.${frozen.action}.title`, { goal: goal.name }),
      message,
      [
        { text: t('common.cancel'), style: 'cancel', onPress: cancel },
        { text: t(`goalDetail.reserve.${frozen.action}`), onPress: () => {
          if (!alertOpen.current || !active.current) return
          alertOpen.current = false
          if (isGoalWriteBlocked()) { setConfirming(false); return }
          setWriting(true)
          void onWrite(frozen.amount, frozen.note).then(() => {
            setAmountInput('')
            setNote(null)
            setFailure(null)
            onSuccess(announcement)
          }).catch((error) => setFailure(classifyReserveFailure(error, frozen.action))).finally(() => { setConfirming(false); setWriting(false) })
        } },
      ],
      { cancelable: true, onDismiss: cancel },
    )
  }

  return (
    <View style={styles.form}>
      {review ? <Text variant="bodyStrong">{review.name}</Text> : null}
      <Text tone="muted" variant="meta">{t(review ? 'goals.contribution.reserve' : 'goalDetail.reserve.helper')}</Text>
      {available !== undefined ? <LeadStat label={t('goals.contribution.available')} text={formatMoney(roundDownToCurrency(available, goal.currencyCode), { locale, currency: goal.currencyCode })} /> : null}
      {available !== undefined ? <HeldInBudget held={review ? heldInBudget : assignable?.heldInBudget} available={roundDownToCurrency(available, goal.currencyCode)} currency={goal.currencyCode} locale={locale} /> : null}
      {action === 'assign' && assignable?.exchangeRateMissing ? <Text tone="muted" variant="meta">{t('goalDetail.reserve.failures.no-rate', { currency: goal.currencyCode })}</Text> : null}
      {checking ? <Text tone="muted">{t('goalCreate.checking')}</Text> : null}
      {checkFailed ? (
        <View>
          <Text tone="muted">{t('goalCreate.checkFailed')}</Text>
          {onCheckAvailable ? <Button label={t('common.retry')} variant="link" onPress={onCheckAvailable} /> : null}
        </View>
      ) : null}
      {action === 'move-out' && rest === null && goal.availableAmount !== undefined ? <LeadStat label={t('goals.available')} text={formatMoney(roundDownToCurrency(goal.availableAmount, goal.currencyCode), { locale, currency: goal.currencyCode })} /> : null}
      {failure ? <Notice key={turn} scrollIntoView tone="destructive" title={failure === 'limit' && review
        ? t('goals.contribution.limit', { amount: formatMoney(review.amount, { locale, currency: goal.currencyCode }) })
        : t(`goalDetail.reserve.failures.${failure}`, { amount: smallestUnit, currency: goal.currencyCode })} /> : null}
      {rest !== null ? <Text>{t('goalDetail.reserve.rest.left', { amount: restBelow })}</Text> : <Field label={t('goalDetail.reserve.amount')} hint={t('goalDetail.reserve.amountHint', { currency: goal.currencyCode, amount: smallestUnit })} value={amountInput} onChange={(value) => { setAmountInput(value); setFailure(null) }} editable={!disabled && !confirming} money invalid={failure === 'validation' || failure === 'insufficient-reserve' || failure === 'limit' || failure === 'not-available'} />}
      {!takesNote || rest !== null ? null : note === null
        ? <Button label={t('goalDetail.reserve.note.add')} variant="link" disabled={disabled || confirming} onPress={() => setNote('')} />
        : <Field autoFocus label={t('goalDetail.reserve.note.label')} hint={t('goalDetail.reserve.note.hint')} value={note} onChange={setNote} editable={!disabled && !confirming} error={noteError} />}
      <View style={styles.formActions}>
        <Button
          block
          disabled={disabled || checking || confirming || (rest === null && (amountInput.trim() === '' || noteError !== undefined))}
          label={pending ? t('goalDetail.reserve.working') : t(rest === null ? `goalDetail.reserve.${action}` : 'goalDetail.reserve.rest.action')}
          loading={pending || writing}
          onPress={requestConfirmation}
        />
        <Button block label={t('common.cancel')} onPress={onCancel} variant="secondary" disabled={confirming} />
      </View>
    </View>
  )
}

type MetadataDraft<T, Value = string> = { value: Value; original: T; changed: boolean }

/** What a field shows: what was typed, unless it was typed back to a value that has changed since. */
function draftText<T, Value>(draft: MetadataDraft<T, Value> | null, current: T, formatted: Value): Value {
  return draft && (draft.changed || draft.original === current) ? draft.value : formatted
}

const debtFields = ['currentBalance', 'annualInterestRatePercent', 'minimumPayment', 'extraPayment'] as const
type DebtField = typeof debtFields[number]

function MetadataEditor({ goal, pending, disabled, onSave, onDirtyChange, onCancel }: { goal: GoalDetailViewModel; pending: boolean; disabled: boolean; onSave: GoalDetailScreenProps['onSaveMetadata']; onDirtyChange: (dirty: boolean) => void; onCancel: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [descriptionDraft, setDescriptionDraft] = useState<MetadataDraft<string> | null>(null)
  const [dateDraft, setDateDraft] = useState<MetadataDraft<string> | null>(null)
  const [priorityDraft, setPriorityDraft] = useState<MetadataDraft<number, number> | null>(null)
  const [debtDrafts, setDebtDrafts] = useState<Partial<Record<DebtField, MetadataDraft<number | null>>>>({})
  const [nameDraft, setNameDraft] = useState<MetadataDraft<string> | null>(null)
  const [targetDraft, setTargetDraft] = useState<MetadataDraft<number> | null>(null)
  const [monthlyDraft, setMonthlyDraft] = useState<MetadataDraft<number | null> | null>(null)
  const [failure, setFailure, turn] = useRefusal<GoalWriteFailure | 'validation'>()
  const shown = (amount: number) => formatNumberInput(roundToCurrency(amount, goal.currencyCode), locale)
  const canonicalTarget = shown(goal.targetAmount)
  const canonicalMonthly = goal.monthlyContributionTarget === null ? '' : shown(goal.monthlyContributionTarget)
  // An amount left as it is shown stays as it is stored, which can be with more decimals.
  const read = (text: string, stored: number | null) => (
    stored !== null && text === shown(stored) ? stored : parseLocalizedGoalMoney(text, locale, goal.currencyCode)
  )
  const name = draftText(nameDraft, goal.name, goal.name)
  const target = draftText(targetDraft, goal.targetAmount, canonicalTarget)
  const monthly = draftText(monthlyDraft, goal.monthlyContributionTarget, canonicalMonthly)
  const trimmedName = name.trim()
  const smallestUnit = formatMoneyForDisplay(smallestAmount(goal.currencyCode), { locale, currency: goal.currencyCode }, false)
  const candidateTarget = read(target, goal.targetAmount)
  const candidateMonthly = monthly.trim() === '' ? null : read(monthly, goal.monthlyContributionTarget)
  const storedDescription = goal.description ?? ''
  const description = draftText(descriptionDraft, storedDescription, storedDescription)
  const descriptionChanged = description.trim() !== storedDescription.trim()
  const storedDate = goal.targetDate?.slice(0, 10) ?? ''
  const targetDate = draftText(dateDraft, storedDate, storedDate)
  const dateChanged = targetDate !== storedDate
  const date = dateChanged && targetDate ? parseGoalTargetDate(targetDate) : null
  const priority = draftText(priorityDraft, goal.priority, goal.priority)
  const debtValues = {
    currentBalance: goal.currentBalance,
    annualInterestRatePercent: goal.annualInterestRateBps === null ? null : goal.annualInterestRateBps / 100,
    minimumPayment: goal.minimumPayment,
    extraPayment: goal.extraPayment ?? 0,
  }
  const debtText = (field: DebtField) => {
    const stored = debtValues[field]
    if (stored === null) return ''
    return field === 'annualInterestRatePercent' ? formatNumberInput(stored, locale) : shown(stored)
  }
  const readDebt = (field: DebtField, text: string) => {
    const typed = parseDebtInput(field, text, locale, goal.currencyCode)
    // A balance typed again says what is owed today, even when the number is the same: it is always sent.
    if (field === 'currentBalance') return { value: typed, changed: true, invalid: typed === null }
    if (text === debtText(field)) return { value: debtValues[field], changed: false, invalid: false }
    return { value: typed, changed: typed !== debtValues[field], invalid: typed === null }
  }
  const debt = goal.isDebt ? debtFields.map((field) => {
    const draft = debtDrafts[field] ?? null
    const text = draftText(draft, debtValues[field], debtText(field))
    return { field, text, ...(draft ? readDebt(field, text) : { value: debtValues[field], changed: false, invalid: false }) }
  }) : []
  const changes: GoalMetadataWrite = buildGoalMetadataChanges(goal, {
    name: trimmedName,
    targetAmount: goal.isDebt ? goal.targetAmount : candidateTarget ?? goal.targetAmount,
    monthlyContributionTarget: goal.isDebt ? goal.monthlyContributionTarget : candidateMonthly,
  }) ?? {}
  if (descriptionChanged) changes.description = description.trim() || null
  if (priority !== goal.priority) changes.priority = priority
  if (dateChanged) changes.targetDate = date

  for (const { field, value, changed } of debt) if (changed && value !== null) changes[field] = value

  const nameInvalid = trimmedName.length < 1 || trimmedName.length > 100
  const invalid = nameInvalid || (dateChanged && !!targetDate && !date) || debt.some((field) => field.invalid) ||
    (!goal.isDebt && (candidateTarget === null || (monthly.trim() !== '' && candidateMonthly === null)))
  const rawChanged = name !== goal.name || target !== canonicalTarget || monthly !== canonicalMonthly ||
    dateChanged || descriptionChanged || priority !== goal.priority || debt.some(({ changed }) => changed)
  const dirty = Object.keys(changes).length > 0 || (rawChanged && invalid)
  const saveEnabled = !disabled && dirty
  useReportDirty(dirty, onDirtyChange)

  const save = async () => {
    if (!saveEnabled) return
    if (invalid) { setFailure('validation'); return }
    if (!goalMetadataWriteSchema.safeParse(changes).success) { setFailure('validation'); return }
    setFailure(null)
    try { await onSave(changes) } catch (error) { setFailure(classifyGoalWriteFailure(error)) }
  }

  const changeName = (value: string) => {
    setNameDraft({ value, original: goal.name, changed: value.trim() !== goal.name.trim() })
    setFailure(null)
  }
  const changeTarget = (value: string) => {
    setTargetDraft({ value, original: goal.targetAmount, changed: read(value, goal.targetAmount) !== goal.targetAmount })
    setFailure(null)
  }
  const changeMonthly = (value: string) => {
    const unchanged = value.trim() === ''
      ? goal.monthlyContributionTarget === null
      : goal.monthlyContributionTarget !== null && read(value, goal.monthlyContributionTarget) === goal.monthlyContributionTarget
    setMonthlyDraft({ value, original: goal.monthlyContributionTarget, changed: !unchanged })
    setFailure(null)
  }
  const changePriority = (value: number) => {
    setPriorityDraft({ value, original: goal.priority, changed: value !== goal.priority })
    setFailure(null)
  }
  const changeDate = (value: string) => {
    setDateDraft({ value, original: storedDate, changed: value !== storedDate })
    setFailure(null)
  }
  const changeDescription = (value: string) => {
    setDescriptionDraft({ value, original: storedDescription, changed: value.trim() !== storedDescription.trim() })
    setFailure(null)
  }
  const changeDebt = (field: DebtField, value: string) => {
    setDebtDrafts((previous) => ({ ...previous, [field]: { value, original: debtValues[field], changed: readDebt(field, value).changed } }))
    setFailure(null)
  }
  // The field that answers a refused save: a debt has no message of its own for it.
  const refusedField = failure !== 'validation' || !goal.isDebt ? null : nameInvalid ? 'name' : debt.find((field) => field.invalid)?.field
  const debtError = (field: DebtField) => {
    if (field === 'annualInterestRatePercent') return t('goalCreate.rateError')
    return t(field === 'minimumPayment' ? 'goalCreate.fieldErrors.monthly' : 'goalCreate.extraError', { amount: smallestUnit })
  }

  return (
    <View style={styles.form}>
      <Text tone="muted" variant="meta">{t('goalDetail.editor.helper')}</Text>
      {/* A debt's fields say what is wrong themselves: some of them take zero. */}
      {failure && !(failure === 'validation' && goal.isDebt) ? <Notice key={turn} scrollIntoView tone="destructive" title={t(`goalDetail.writeFailures.${failure}`, { amount: smallestUnit })} /> : null}
      <Field label={t('goalDetail.editor.name')} value={name} onChange={changeName} editable={!disabled} maxLength={100} error={failure === 'validation' && nameInvalid ? t('goalCreate.fieldErrors.name') : undefined} refusedTurn={refusedField === 'name' ? turn : undefined} />
      <GoalPriorityField disabled={disabled} value={priority} onChange={changePriority} />
      {goal.isDebt ? debt.map(({ field, text, invalid: fieldInvalid }) => (
        <Field key={field} label={t(`goalCreate.${field}`)} value={text} money editable={!disabled} onChange={(value) => changeDebt(field, value)} error={failure === 'validation' && fieldInvalid ? debtError(field) : undefined} refusedTurn={refusedField === field ? turn : undefined} />
      )) : (
        <>
          <Field label={t('goalDetail.editor.target')} value={target} onChange={changeTarget} editable={!disabled} money invalid={failure === 'validation' && candidateTarget === null} />
          <Field label={t('goalDetail.editor.monthly')} hint={t('goalDetail.editor.monthlyHint')} value={monthly} onChange={changeMonthly} editable={!disabled} money invalid={failure === 'validation' && monthly.trim() !== '' && candidateMonthly === null} />
        </>
      )}
      <DateField label={t('goalCreate.date')} disabled={disabled} minimumDate={tomorrow()} optional value={targetDate || null} onChange={(value) => changeDate(value ?? '')} error={dateChanged && targetDate && !date ? t('goalCreate.fieldErrors.date') : undefined} />
      <Field label={t('goalCreate.description')} value={description} editable={!disabled} maxLength={500} onChange={changeDescription} />
      <View style={styles.formActions}>
        <Button block disabled={!saveEnabled} label={pending ? t('goalDetail.editor.saving') : t('goalDetail.editor.save')} loading={pending} onPress={save} />
        <Button block label={t('common.cancel')} onPress={onCancel} variant="secondary" />
      </View>
    </View>
  )
}

/** `refusedTurn` is for the field that answers a refused save: it scrolls into view with its error, again for each turn. */
function Field({ label, hint, value, onChange, editable, autoFocus = false, money = false, maxLength, error, refusedTurn, invalid = Boolean(error) }: { label: string; hint?: string; autoFocus?: boolean; value: string; onChange: (value: string) => void; editable: boolean; money?: boolean; maxLength?: number; error?: string; refusedTurn?: number; invalid?: boolean }) {
  const palette = usePalette()
  const ref = useMessageInView<ViewInstance>(refusedTurn === undefined || !error ? null : error, refusedTurn)
  const [focused, setFocused] = useState(false)
  const readingNote = useReadingNote({ value, keyboardType: money ? 'decimal-pad' : 'default' })
  return (
    <View ref={ref} style={styles.field}>
      <Text variant="metaStrong">{label}</Text>
      <BoxedInput
        accessibilityHint={error ?? hint}
        accessibilityLabel={label}
        autoFocus={autoFocus}
        editable={editable}
        keyboardType={money ? 'decimal-pad' : 'default'}
        maxLength={maxLength}
        onBlur={() => setFocused(false)}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        placeholderTextColor={palette.mutedForeground}
        style={[
          styles.input,
          money && styles.moneyInput,
          { color: palette.foreground, borderColor: invalid ? palette.destructiveText : focused ? palette.ring : palette.input, borderWidth: focused || invalid ? 2 : 1 },
          !editable && styles.inert,
        ]}
        value={value}
      />
      {readingNote ? <Text accessibilityLiveRegion="polite" tone="muted" variant="meta">{readingNote}</Text> : null}
      {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      {hint ? <Text tone="muted" variant="label">{hint}</Text> : null}
    </View>
  )
}

function AccountContextEditor({ goal, state, pending, disabled, isGoalWriteBlocked, onLink, onUnlink, onRetry }: { goal: GoalDetailViewModel; state: GoalAccountContextState; pending: boolean; disabled: boolean; isGoalWriteBlocked: GoalDetailScreenProps['isGoalWriteBlocked']; onLink: GoalDetailScreenProps['onLinkAccount']; onUnlink: GoalDetailScreenProps['onUnlinkAccount']; onRetry?: GoalDetailScreenProps['onRetryAccounts'] }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const linkedIds = useMemo(() => new Set(goal.linkedAccounts.map(({ accountId }) => accountId)), [goal.linkedAccounts])
  const available = state.accounts.filter(({ accountId }) => accountId > 0 && !linkedIds.has(accountId))
  const [selected, setSelected] = useState<number | null>(null)
  const [failure, setFailure, turn] = useRefusal<GoalWriteFailure>()
  const selectedAccount = available.find(({ accountId }) => accountId === selected)
  const link = async () => {
    if (!selectedAccount || disabled) return
    setFailure(null)
    try { await onLink(selectedAccount.accountId); setSelected(null) } catch (error) { setFailure(classifyGoalWriteFailure(error)) }
  }
  const confirmUnlink = (account: GoalAccountOption) => Alert.alert(
    t('goalDetail.accounts.unlinkTitle', { account: account.name ?? t('goals.unnamedAccount') }),
    t('goalDetail.accounts.unlinkMessage', { account: account.name ?? t('goals.unnamedAccount') }),
    [{ text: t('common.cancel'), style: 'cancel' }, { text: t('goalDetail.accounts.unlink'), style: 'destructive', onPress: () => {
      if (isGoalWriteBlocked()) return
      void onUnlink(account.accountId).catch((error) => setFailure(classifyGoalWriteFailure(error)))
    } }],
  )

  return (
    <View style={styles.accounts}>
      {failure ? <Notice key={turn} scrollIntoView tone="destructive" title={t(`goalDetail.writeFailures.${failure}`)} /> : null}
      {goal.linkedAccounts.length > 0 ? (
        <View>
          {goal.linkedAccounts.map((account, index) => (
            <View key={account.accountId}>
              {index > 0 ? <Divider /> : null}
              <View style={styles.accountRow}>
                <Text style={styles.shrink} variant="meta">{account.name ?? t('goals.unnamedAccount')}</Text>
                <Button
                  accessibilityLabel={t('goalDetail.accounts.unlinkNamed', { account: account.name ?? t('goals.unnamedAccount') })}
                  disabled={disabled}
                  label={t('goalDetail.accounts.unlink')}
                  onPress={() => confirmUnlink(account)}
                  size="sm"
                  variant="ghost"
                />
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {state.status === 'loading' ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('goalDetail.accounts.loading')}</Text> : null}
      {state.status === 'error' || state.status === 'invalid-response' ? (
        <Notice action={onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : null} message={t(`goalDetail.accounts.${state.status}`)} />
      ) : null}
      {state.status === 'loaded' && available.length === 0 && goal.linkedAccounts.length === 0 ? <Text tone="muted" variant="meta">{t('goalDetail.accounts.noneAvailable')}</Text> : null}
      {available.length > 0 ? (
        <View style={[styles.choices, { borderColor: palette.input }]}>
          {available.map((account, index) => {
            const isSelected = selected === account.accountId
            return (
              <Pressable
                key={account.accountId}
                accessible
                accessibilityLabel={account.name ?? t('goals.unnamedAccount')}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSelected, disabled }}
                disabled={disabled}
                onPress={() => setSelected(account.accountId)}
                style={({ pressed }) => [
                  styles.choice,
                  index > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                  isSelected && { backgroundColor: palette.primarySoft },
                  pressed && { backgroundColor: palette.muted },
                ]}
              >
                <Text style={styles.shrink} variant="meta">{account.name ?? t('goals.unnamedAccount')}</Text>
                {isSelected ? <Icon color={palette.primary} name="check" size={themeTokens.size.iconSmall} /> : null}
              </Pressable>
            )
          })}
        </View>
      ) : null}
      {available.length > 0 ? (
        <Button block disabled={!selectedAccount || disabled} icon="link" label={pending ? t('goalDetail.accounts.linking') : t('goalDetail.accounts.link')} onPress={link} />
      ) : null}
    </View>
  )
}

/** What moved in and out of the goal, newest first. */
function ActivitySection({ state, locale, disabled, isGoalWriteBlocked, onLoadMore, onRetry, onUndoFunding }: {
  state: LoadedState
  locale: string
  disabled: boolean
  isGoalWriteBlocked: GoalDetailScreenProps['isGoalWriteBlocked']
  onLoadMore: GoalDetailScreenProps['onLoadMore']
  onRetry: GoalDetailScreenProps['onRefresh']
  /** Omitted for someone who can't change the goal. */
  onUndoFunding?: GoalDetailScreenProps['onUndoFunding']
}) {
  const { t } = useTranslation()
  const loaded = state.activityStatus === 'loaded'
  const [failure, setFailure, turn] = useRefusal<GoalWriteFailure>()
  const confirmUndo = (fundingId: number, amount: string) => Alert.alert(
    t('goalDetail.undoFunding.title'),
    t('goalDetail.undoFunding.message', { amount }),
    [{ text: t('common.cancel'), style: 'cancel' }, { text: t('goalDetail.undoFunding.action'), style: 'destructive', onPress: () => {
      if (isGoalWriteBlocked()) return
      setFailure(null)
      void onUndoFunding?.(fundingId).catch((error) => setFailure(classifyGoalWriteFailure(error)))
    } }],
  )
  return (
    <Section
      aside={loaded && state.data.totalActivities > 0 ? t('goalDetail.activityCount', { loaded: state.data.activities.length, total: state.data.totalActivities }) : undefined}
      title={t('goalDetail.activity')}
      variant="open"
    >
      {failure ? <Notice key={turn} scrollIntoView tone="destructive" title={t(`goalDetail.writeFailures.${failure}`)} /> : null}
      {state.activityStatus === 'loading' ? <Text accessibilityLabel={t('goalDetail.activityLoading')} accessibilityRole="progressbar" tone="muted" variant="meta">{t('goalDetail.activityLoading')}</Text> : null}
      {state.activityStatus === 'error' ? (
        <View style={styles.activityError}>
          <Text accessibilityRole="alert" tone="muted" variant="meta">{t('goalDetail.activityError')}</Text>
          <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="secondary" style={styles.hug} />
        </View>
      ) : null}
      {loaded && state.data.activities.length === 0 ? <Text tone="muted" variant="meta">{t('goalDetail.activityEmpty')}</Text> : null}
      {loaded && state.data.activities.length > 0 ? (
        <View>
          {state.data.activities.map((activity, index) => (
            <ActivityRow key={activity.id} activity={activity} first={index === 0} locale={locale} undoDisabled={disabled} onUndo={onUndoFunding ? confirmUndo : undefined} />
          ))}
        </View>
      ) : null}
      {state.loadMoreError ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('goalDetail.loadMoreError')}</Text> : null}
      {state.hasMore ? <Button disabled={state.loadingMore} label={state.loadingMore ? t('goalDetail.loadingMore') : t('goalDetail.loadMore')} onPress={async () => { await onLoadMore() }} style={styles.loadMore} variant="secondary" /> : null}
    </Section>
  )
}

// Activity amounts are unsigned. A funding reversal returns money to the goal.
const activityDirection: Partial<Record<GoalActivityViewModel['type'], string>> = {
  assigned: '+', moved_in: '+', transaction_funding_reversed: '+', moved_out: '−', spent_from_goal: '−',
}

function ActivityRow({ activity, first, locale, undoDisabled, onUndo }: { activity: GoalActivityViewModel; first: boolean; locale: string; undoDisabled: boolean; onUndo?: (fundingId: number, amount: string) => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const date = formatGoalDate(activity.occurredAt, locale)
  const money = (value: number) => formatMoney(value, { locale, currency: activity.currencyCode })
  // Rounded down, as when it was confirmed: all of 6.0068 was 6.00.
  const isRest = activity.amount !== null && isBelowSmallestAmount(activity.amount, activity.currencyCode)
  const unsigned = activity.amount === null
    ? null
    : isRest
      ? t('goalDetail.lessThan', { amount: money(smallestAmount(activity.currencyCode)) })
      : money(roundDownToCurrency(activity.amount, activity.currencyCode))
  const amount = unsigned === null || isRest ? unsigned : (activityDirection[activity.type] ?? '') + unsigned
  const title = t(`goalDetail.activityType.${activity.type}`)
  // Said in words, not colour alone.
  const expiredWarning = activity.transactionExpired ? t('goalDetail.transactionExpired') : null
  const { fundingId } = activity
  return (
    <ListRow
      actions={onUndo && fundingId !== null && unsigned !== null ? (
        <Button accessibilityLabel={t('goalDetail.undoFunding.named', { amount: unsigned })} disabled={undoDisabled} label={t('goalDetail.undoFunding.action')} onPress={() => onUndo(fundingId, unsigned)} size="sm" style={styles.hug} variant="secondary" />
      ) : undefined}
      accessibilityLabel={[title, date, amount, activity.note, expiredWarning].filter(Boolean).join(', ')}
      figure={amount ? <Text variant="amount">{amount}</Text> : undefined}
      leading={<DateBlock date={new Date(activity.occurredAt)} withYear />}
      meta={[activity.note]}
      separated={!first}
      testID="goal-activity-row"
      title={title}
    >
      {expiredWarning ? (
        <View style={styles.expired}>
          <Icon color={palette.warningText} name="circle-help" size={14} />
          <Text style={styles.shrink} tone="warning" variant="label">{expiredWarning}</Text>
        </View>
      ) : null}
    </ListRow>
  )
}

function MenuItem({ icon, label, onPress, destructive = false, disabled = false }: { icon?: IconName; label: string; onPress: () => void; destructive?: boolean; disabled?: boolean }) {
  const palette = usePalette()
  const color = destructive ? palette.destructiveText : palette.foreground
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: palette.accent }, disabled && styles.inert]}
    >
      {icon ? <Icon color={color} name={icon} size={themeTokens.size.iconSmall} /> : null}
      <Text style={{ color }} variant="meta">{label}</Text>
    </Pressable>
  )
}

function LoadingState({ label, onBack }: { label: string; onBack: () => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <View style={styles.loading}>
        <BackControl fallback="/goals" label={t('goalDetail.back')} onPress={onBack} />
        <View accessible accessibilityLabel={label} accessibilityRole="progressbar" style={styles.loadingBlocks}>
          {[200, 320, 320].map((width, index) => <View key={index} style={[styles.skeleton, { width, backgroundColor: palette.muted }]} />)}
        </View>
      </View>
    </SafeAreaView>
  )
}

function FailureState({ state, onBack, onRetry, onLogout }: { state: 'error' | 'not-found' | 'invalid-id' | 'invalid-response'; onBack: () => void; onRetry: () => void | Promise<void>; onLogout: () => void | Promise<void> }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const key = state === 'not-found' ? 'notFound' : state === 'invalid-id' ? 'invalidId' : state === 'invalid-response' ? 'invalidResponse' : 'error'
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <BackControl fallback="/goals" label={t('goalDetail.back')} onPress={onBack} />
          <Card density="standalone">
            <View style={styles.form}>
              <Text accessibilityRole="header" variant="section">{t(`goalDetail.${key}.title`)}</Text>
              <Text tone="muted" variant="meta">{t(`goalDetail.${key}.message`)}</Text>
              <View style={styles.actionRow}>
                {state === 'error' || state === 'invalid-response' ? <Button label={t('common.retry')} onPress={onRetry} /> : null}
                <Button label={t('common.signOut')} onPress={onLogout} variant="secondary" />
              </View>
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
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  overflow: { marginRight: -11, marginVertical: -6 },
  flex: { flex: 1 },
  header: { gap: themeTokens.spacing[4] },
  hug: { alignSelf: 'flex-start' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  figureBlock: { gap: themeTokens.spacing[6] },
  shrink: { flexShrink: 1 },
  form: { gap: themeTokens.spacing[4] },
  formActions: { gap: themeTokens.spacing[2] },
  field: { gap: themeTokens.spacing[2] },
  input: { ...themeTokens.typography.scale.input, minHeight: themeTokens.size.control, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[3] },
  moneyInput: { fontFamily: themeTokens.typography.scale.amount.fontFamily },
  inert: { opacity: 0.5 },
  accounts: { gap: themeTokens.spacing[3] },
  accountRow: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  choices: { borderWidth: 1, borderRadius: themeTokens.radius.md, overflow: 'hidden' },
  choice: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[3] },
  activityError: { gap: themeTokens.spacing[3] },
  loadMore: { alignSelf: 'flex-start', minHeight: themeTokens.touchTarget.minimum },
  expired: { flexDirection: 'row', alignItems: 'flex-start', gap: themeTokens.spacing[1] },
  menuItem: { minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], paddingHorizontal: themeTokens.spacing[2], borderRadius: themeTokens.radius.sm },
  loading: { flex: 1, padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[6] },
  loadingBlocks: { gap: themeTokens.spacing[4] },
  skeleton: { height: 48, maxWidth: '100%', borderRadius: themeTokens.radius.lg },
})
