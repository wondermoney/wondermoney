import { amountPerOccurrence, previewBudgetEdit, signedAdjustment, type BudgetEditPlan } from '@wondermoney/shared/budget-recurrence'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'

import { useReportBudgetEdit } from './budget-edits'
import { budgetCategoryWriteSchema, type BudgetCategoryWrite, type BudgetRecurrence, type BudgetSuggestionDto } from './budgets-contract'
import { normalizePlannedMonthly, occurrencesPerYear, type BudgetCategoryChildViewModel } from './budgets-view-model'
import { classifyBudgetCategoryWriteFailure, removesAdjustments, type BudgetCategoryWriteFailure } from './use-budget-category-mutation'
import { FormSwitchRow } from '@/components/ui/form-row'
import { useReadingNote } from '@/components/ui/use-reading-note'
import { parseNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useChangedSinceOpening, useDiscardOnClose, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens, type Palette } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

export type BudgetCategoryScope = 'month' | 'following-months'

const recurrences: readonly BudgetRecurrence[] = ['MONTHLY_14', 'MONTHLY', 'QUARTERLY', 'BI_ANNUALLY', 'ANNUALLY']

/** The typed amount, read in the app's language; `null` unless it is positive. */
export function parseRawBudgetAmount(value: string, locale: string): number | null {
  const amount = parseNumberInput(value, locale)
  return amount !== null && amount > 0 ? amount : null
}

/** The typed adjustment with its sign, 0 for an empty field and `null` for an amount that can't be one. */
const readAdjustment = (value: string, takeOut: boolean, locale: string, currency: string): number | null => {
  const amount = value.trim() === '' ? 0 : parseNumberInput(value, locale)
  return amount === null ? null : signedAdjustment(amount, takeOut, currency)
}

const confirmChange = (title: string, message: string, cancel: string, proceed: string, style?: 'destructive') => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: proceed, style, onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) })
})

export function BudgetCategoryEditor({ child, currency, year, month, locale, pending, palette, suggestion, review, onSave, onCancel, onDirtyChange }: { child: BudgetCategoryChildViewModel; currency: string; year: number; month: number; locale: string; pending: boolean; palette: Palette; review?: BudgetEditPlan; suggestion?: BudgetSuggestionDto | null; onSave: (value: BudgetCategoryWrite) => Promise<void>; onCancel: () => void; onDirtyChange?: (dirty: boolean) => void }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const plainNumber = (figure: number) => formatNumber(figure, locale, { useGrouping: false, maximumFractionDigits: 20 })
  const initialAmount = plainNumber(child.rawAmount)
  // The month is read again while the editor is open. What it opened with decides what changed, so a
  // save never puts back an older value nobody touched.
  const [opened] = useState(child)
  const [amountInput, setAmountInput] = useState(initialAmount)
  const readingNote = useReadingNote({ value: amountInput, keyboardType: 'decimal-pad' })
  const [recurrence, setRecurrence] = useState<BudgetRecurrence | null>(child.recurrence)
  const [pickedScope, setPickedScope] = useState<BudgetCategoryScope | null>(null)
  const [rolloverEnabled, setRolloverEnabled] = useState(child.rolloverEnabled)
  const [adjustmentInput, setAdjustmentInput] = useState(child.adjustment === 0 ? '' : plainNumber(Math.abs(child.adjustment)))
  const [takeOut, setTakeOut] = useState(child.adjustment < 0)
  const adjustmentNote = useReadingNote({ value: adjustmentInput, keyboardType: 'decimal-pad' })
  // Turning rollover on starts the category from what it already has; after that the same amount
  // is a correction to one month.
  const starting = !opened.rolloverEnabled
  // A starting balance reaches next month only if next month rolls over too, so turning rollover on
  // covers the following months until the person picks a scope.
  const scope = pickedScope ?? (starting && rolloverEnabled ? 'following-months' : 'month')
  // The adjustment counts while rollover shows it, and its direction while there is an amount.
  const shownAdjustment = rolloverEnabled ? adjustmentInput : ''
  const dirty = useChangedSinceOpening([amountInput, recurrence, scope, rolloverEnabled, shownAdjustment, shownAdjustment !== '' && takeOut])
  useReportDirty(dirty, onDirtyChange)
  useReportBudgetEdit(dirty)
  const cancel = useDiscardOnClose({ dirty, busy: pending, onClose: onCancel })
  const adjustment = readAdjustment(adjustmentInput, takeOut, locale, currency)
  const [failure, setFailure] = useState<BudgetCategoryWriteFailure | null>(null)
  const amount = parseRawBudgetAmount(amountInput, locale)
  const plan = amount === null || recurrence === null ? null : { amount, recurrence }
  const forward = scope === 'following-months'
  const planChanged = plan !== null && (plan.amount !== opened.rawAmount || plan.recurrence !== opened.recurrence)
  const others: Pick<BudgetCategoryWrite, 'adjustment' | 'rolloverEnabled'> = {
    ...(rolloverEnabled !== opened.rolloverEnabled ? { rolloverEnabled } : {}),
    ...(rolloverEnabled && adjustment !== null && adjustment !== opened.adjustment ? { adjustment: adjustment || null } : {}),
  }
  // One month takes only what changed. The following months may have plans of their own, so they get
  // this one only when it changed or when copying it forward is all the person asked for. It then
  // goes with its recurrence: an amount alone would be another monthly plan under another recurrence.
  const copiesPlan = forward && (planChanged || (pickedScope !== null && Object.keys(others).length === 0))
  const changes: Omit<BudgetCategoryWrite, 'applyToFollowingMonths'> = {
    ...(plan && (copiesPlan || plan.amount !== opened.rawAmount) ? { amount: plan.amount } : {}),
    ...(plan && (copiesPlan || plan.recurrence !== opened.recurrence) ? { recurrency: plan.recurrence } : {}),
    ...others,
  }
  const value: BudgetCategoryWrite = { ...changes, applyToFollowingMonths: forward }
  // The confirmation alert can outlive the review when a role or month changes.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  // Left alone, the month keeps the adjustment it has now.
  const preview = review && plan && previewBudgetEdit(review, normalizePlannedMonthly(plan.amount, plan.recurrence), rolloverEnabled, adjustment === opened.adjustment ? undefined : adjustment ?? 0)
  const valid = plan !== null && budgetCategoryWriteSchema.safeParse(value).success && (!rolloverEnabled || adjustment !== null)

  // Follows the recurrence picked here: applying it fills the amount per occurrence. Without a
  // recurrence yet there is no such amount, so it can only be read.
  const suggested = suggestion?.hasEnoughData ? suggestion.suggested : null
  const suggestedAmount = suggested === null || recurrence === null ? null : amountPerOccurrence(suggested, occurrencesPerYear[recurrence], currency)
  const perPeriod = (figure: number, period: BudgetRecurrence) => t(`budgetCategory.suggestionPeriod.${period}`, { amount: formatMoney(figure, { currency, locale }) })
  const suggestionText = (monthly: number) => {
    if (suggestedAmount === null || recurrence === null) return perPeriod(monthly, 'MONTHLY')
    if (recurrence === 'MONTHLY') return formatMoney(monthly, { currency, locale })
    return `${perPeriod(suggestedAmount, recurrence)} (${perPeriod(monthly, 'MONTHLY')})`
  }

  const save = async () => {
    if (pending || !valid) { setFailure('invalid'); return }
    if (Object.keys(changes).length === 0) { onCancel(); return }
    if (forward) {
      const formatter = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })
      const start = formatter.format(new Date(Date.UTC(year, month - 1, 15)))
      const confirmed = await confirmChange(
        t('budgetCategory.confirmTitle'),
        [
          t(copiesPlan ? 'budgetCategory.confirmMessage' : 'budgetCategory.confirmChangesMessage', { start }),
          ...(changes.adjustment ? [t('budgetCategory.confirmAdjustmentStays')] : []),
        ].join(' '),
        t('common.cancel'),
        t('budgetCategory.confirmAction'),
      )
      if (!confirmed) return
    }
    // Asked again, with their agreement, when the save would remove an adjustment.
    const send = async (change: BudgetCategoryWrite) => {
      if (review && (!mounted.current || Date.now() >= review.expiresAt)) return
      setFailure(null)
      try {
        await onSave(change)
        onCancel()
      } catch (error) {
        if (!removesAdjustments(error) || change.removeAdjustments) {
          setFailure(classifyBudgetCategoryWriteFailure(error))
          return
        }
        const agreed = await confirmChange(t('budgetAdjustment.removeTitle'), t('budgetAdjustment.removeBody'), t('common.cancel'), t('budgetAdjustment.removeConfirm'), 'destructive')
        if (agreed) await send({ ...change, removeAdjustments: true })
      }
    }
    await send(value)
  }

  return <View accessibilityLabel={t('budgetCategory.editorLabel', { name: child.name })} style={[styles.editor, { borderColor: palette.border, backgroundColor: palette.muted }]}>
    <Text accessibilityRole="header" style={[styles.title, { color: palette.foreground }]}>{t('budgetCategory.title', { name: child.name })}</Text>
    <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t(review ? 'budgetReview.helper' : 'budgetCategory.rawHelper')}</Text>
    {failure ? <Text accessibilityRole="alert" style={[styles.alert, { color: palette.foreground, borderColor: palette.destructive }]}>{t(`budgetCategory.failures.${failure}`)}</Text> : null}
    <Text style={[styles.label, { color: palette.foreground }]}>{t('budgetCategory.amount')}</Text>
    <TextInput accessibilityLabel={t('budgetCategory.amount')} accessibilityHint={t('budgetCategory.amountHint')} editable={!pending} keyboardType="decimal-pad" value={amountInput} onChangeText={setAmountInput} style={[styles.input, { color: palette.foreground, borderColor: palette.border, backgroundColor: palette.background }]} />
    {readingNote ? <Text accessibilityLiveRegion="polite" style={[styles.helper, { color: palette.mutedForeground }]}>{readingNote}</Text> : null}
    {plan ? <Equivalents amount={plan.amount} currency={currency} locale={locale} palette={palette} recurrence={plan.recurrence} /> : null}
    {preview && review ? (
      <View accessibilityLiveRegion="polite" style={styles.preview}>
        <Text style={[textStyles.bodyStrong, { color: palette.foreground }]}>{t('budgetReview.preview')}</Text>
        {([
          ['spent', review.spent],
          ['remaining', preview.remaining],
          ['total', preview.total],
          ['gap', preview.gap],
        ] as const).map(([label, amount]) => amount === null ? null : (
          <View key={label} accessible style={styles.figure} testID={`budget-review-${label}`}>
            <Text style={[textStyles.body, { color: palette.foreground }]}>{t(`budgetReview.${label}`)}</Text>
            <Text style={[textStyles.amount, { color: amount < 0 ? palette.destructiveText : palette.foreground }]}>{formatMoney(amount, { currency, locale })}</Text>
          </View>
        ))}
      </View>
    ) : null}
    {suggested !== null ? (
      <View style={[styles.suggestion, { borderColor: palette.border, backgroundColor: palette.background }]}>
        <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('budgetCategory.suggestionLabel', { amount: suggestionText(suggested) })}</Text>
        <EditorButton label={t('budgetCategory.suggestionApply')} disabled={pending || suggestedAmount === null} busy={false} onPress={() => { if (suggestedAmount !== null) setAmountInput(plainNumber(suggestedAmount)) }} palette={palette} />
      </View>
    ) : suggestion ? (
      <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('budgetCategory.suggestionNotEnoughData')}</Text>
    ) : null}
    <Text style={[styles.label, { color: palette.foreground }]}>{t('budgetCategory.recurrence')}</Text>
    {child.recurrence === null ? <Text accessibilityRole="alert" style={[styles.legacy, { color: palette.mutedForeground }]}>{t('budgetCategory.legacyRecurrence')}</Text> : null}
    <View accessibilityRole="radiogroup" style={styles.choices}>{recurrences.map((option) => <Choice key={option} label={t(`budgetMonth.recurrence.${option}`)} selected={recurrence === option} disabled={pending} onPress={() => setRecurrence(option)} palette={palette} />)}</View>
    <View style={[styles.switch, { borderColor: palette.border, backgroundColor: palette.background }]}>
      <FormSwitchRow
        disabled={pending}
        hint={t('budgetCategory.rolloverHint')}
        label={t('budgetCategory.rollover')}
        onValueChange={setRolloverEnabled}
        testID="budget-category-rollover"
        value={rolloverEnabled}
      />
    </View>
    {rolloverEnabled ? (
      <View style={styles.adjustment}>
        <Text style={[styles.label, { color: palette.foreground }]}>{t(starting ? 'budgetAdjustment.starting' : 'budgetAdjustment.label')}</Text>
        <TextInput accessibilityLabel={t(starting ? 'budgetAdjustment.starting' : 'budgetAdjustment.label')} accessibilityHint={t(starting ? 'budgetAdjustment.startingHelp' : 'budgetAdjustment.help')} editable={!pending} keyboardType="decimal-pad" value={adjustmentInput} onChangeText={setAdjustmentInput} style={[styles.input, { color: palette.foreground, borderColor: palette.border, backgroundColor: palette.background }]} testID="budget-category-adjustment" />
        {adjustment === null ? <Text accessibilityRole="alert" style={[styles.helper, { color: palette.destructiveText }]}>{t('budgetAdjustment.invalid')}</Text> : null}
        {adjustmentNote ? <Text accessibilityLiveRegion="polite" style={[styles.helper, { color: palette.mutedForeground }]}>{adjustmentNote}</Text> : null}
        <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t(starting ? 'budgetAdjustment.startingHelp' : 'budgetAdjustment.help')}</Text>
        {starting && scope === 'month' && adjustment ? <Text accessibilityLiveRegion="polite" style={[styles.helper, { color: palette.foreground }]}>{t('budgetAdjustment.startingThisMonth')}</Text> : null}
        {starting ? null : (
          <View accessibilityLabel={t('budgetAdjustment.direction')} accessibilityRole="radiogroup" style={styles.choices}>
            <Choice label={t('budgetAdjustment.add')} selected={!takeOut} disabled={pending} onPress={() => setTakeOut(false)} palette={palette} />
            <Choice label={t('budgetAdjustment.takeOut')} selected={takeOut} disabled={pending} onPress={() => setTakeOut(true)} palette={palette} />
          </View>
        )}
      </View>
    ) : null}
    <Text style={[styles.label, { color: palette.foreground }]}>{t('budgetCategory.scope')}</Text>
    <View accessibilityRole="radiogroup" style={styles.choices}>
      <Choice label={t('budgetCategory.scopeMonth')} selected={scope === 'month'} disabled={pending} onPress={() => setPickedScope('month')} palette={palette} />
      <Choice label={t('budgetCategory.scopeForward')} selected={scope === 'following-months'} disabled={pending} onPress={() => setPickedScope('following-months')} palette={palette} />
    </View>
    <Text style={[styles.scopeNote, { color: palette.mutedForeground }]}>{t('budgetCategory.scopeNote')}</Text>
    <View style={styles.actions}>
      <EditorButton label={pending ? t('budgetCategory.saving') : t('budgetCategory.save')} disabled={!valid || pending} busy={pending} onPress={save} primary palette={palette} />
      <EditorButton label={t('common.cancel')} disabled={pending} busy={false} onPress={() => void cancel()} palette={palette} />
    </View>
  </View>
}

/** Web's two lines under the amount: what it comes to in a year, and in a month. */
function Equivalents({ amount, recurrence, currency, locale, palette }: { amount: number; recurrence: BudgetRecurrence; currency: string; locale: string; palette: Palette }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  return <View accessibilityLiveRegion="polite" testID="budget-category-equivalents">
    <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('budgetCategory.yearlyTotal', { amount: formatMoney(amount * occurrencesPerYear[recurrence], { currency, locale }) })}</Text>
    <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('budgetCategory.monthlyValue', { amount: formatMoney(normalizePlannedMonthly(amount, recurrence), { currency, locale }) })}</Text>
  </View>
}

function Choice({ label, selected, disabled, onPress, palette }: { label: string; selected: boolean; disabled: boolean; onPress: () => void; palette: Palette }) {
  return <Pressable accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: selected, disabled }} disabled={disabled} onPress={onPress} style={[styles.choice, { borderColor: selected ? palette.primary : palette.border, backgroundColor: selected ? palette.primarySoft : palette.background }]}><View style={[styles.radio, { borderColor: selected ? palette.primary : palette.mutedForeground }]}>{selected ? <View style={[styles.radioDot, { backgroundColor: palette.primary }]} /> : null}</View><Text style={[styles.choiceLabel, { color: palette.foreground }]}>{label}</Text></Pressable>
}

function EditorButton({ label, disabled, busy, onPress, primary = false, palette }: { label: string; disabled: boolean; busy: boolean; onPress: () => void | Promise<void>; primary?: boolean; palette: Palette }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, busy }} disabled={disabled} onPress={() => void onPress()} style={[styles.button, { borderColor: primary ? 'transparent' : palette.input, backgroundColor: primary ? palette.primary : 'transparent' }, disabled && styles.disabled]}><Text style={[styles.buttonText, { color: primary ? palette.primaryForeground : palette.foreground }]}>{label}</Text></Pressable>
}

const styles = StyleSheet.create({
  preview: { gap: themeTokens.spacing[1] },
  adjustment: { gap: themeTokens.spacing[2] },
  figure: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: themeTokens.spacing[2] },
  editor: { borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3] }, title: { ...textStyles.section, fontWeight: '700' as const }, helper: { ...textStyles.meta }, label: { ...textStyles.bodyStrong, fontWeight: '700' as const, marginTop: themeTokens.spacing[1] }, input: { ...textStyles.amountBase, minHeight: themeTokens.touchTarget.minimum, borderWidth: 1, borderRadius: themeTokens.radius.md, paddingHorizontal: themeTokens.spacing[3] }, choices: { gap: themeTokens.spacing[2] }, choice: { minHeight: themeTokens.touchTarget.minimum, borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3], flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] }, radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' }, radioDot: { width: 10, height: 10, borderRadius: 5 }, choiceLabel: { ...textStyles.body, flex: 1 }, legacy: { ...textStyles.meta }, scopeNote: { ...textStyles.label }, switch: { borderWidth: 1, borderRadius: themeTokens.radius.md, overflow: 'hidden' }, suggestion: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3], gap: themeTokens.spacing[2] }, actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[3] }, button: { minHeight: themeTokens.touchTarget.minimum, borderWidth: 1, borderRadius: themeTokens.radius.md, justifyContent: 'center', alignItems: 'center', paddingHorizontal: themeTokens.spacing[4] }, buttonText: { ...textStyles.bodyStrong, fontWeight: '700' as const }, disabled: { opacity: 0.45 }, alert: { ...textStyles.meta, borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[3] },
})
