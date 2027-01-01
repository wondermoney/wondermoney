import { amountPerOccurrence, currencyDecimals } from '@wondermoney/shared/budget-recurrence'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { EntityMark } from '@/components/ui/entity-mark'
import { FormTextRow } from '@/components/ui/form-row'
import { Icon } from '@/components/ui/icon'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import { useIsDemoAccount } from '@/features/navigation/demo-banner'
import { parseExactNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { BudgetSuggestionDto } from './budgets-contract'
import { normalizePlannedMonthly, occurrencesPerYear, type BudgetViewModel } from './budgets-view-model'
import { classifyBudgetCategoryWriteFailure, type CategoryChange, type CategoryReview } from './use-budget-category-mutation'

type Props = {
  budget: BudgetViewModel
  suggestions?: ReadonlyMap<number, BudgetSuggestionDto>
  onRetry?: () => void
  onRefresh: () => Promise<BudgetViewModel | null>
  onSave: (review: CategoryReview) => Promise<void>
}

// Eligibility and monthly limits come from the API. Only a matching leaf with a known
// recurrence can be applied without asking for more information in the category editor.
function offersFor(budget: BudgetViewModel, suggestions: Props['suggestions']) {
  return budget.categories.flatMap((group) =>
    group.children.flatMap((child) => {
      const offer = suggestions?.get(child.id)
      if (!child.recurrence || !offer?.hasEnoughData || offer.suggested === null || offer.suggested <= 0) return []
      const amount = amountPerOccurrence(offer.suggested, occurrencesPerYear[child.recurrence], budget.currencyCode)
      return [{ ...child, recurrence: child.recurrence, suggested: amount }]
    }),
  )
}

type Review = { budget: BudgetViewModel; offers: ReturnType<typeof offersFor> }

export function FirstBudgetReview({ budget, suggestions, onRetry, onRefresh, onSave }: Props) {
  const { t } = useTranslation()
  const { readOnly } = useHouseholdMembers()
  const demo = useIsDemoAccount()
  const [review, setReview] = useState<Review | null>(null)
  const [completed, setCompleted] = useState(false)
  if (readOnly || demo) return null
  if (completed) return <Text accessibilityLiveRegion="polite">{t('budgetSuggestions.applied')}</Text>
  // A refresh during a partial save must not reset the draft or its original total.
  if (review)
    return (
      <ReviewSheet
        {...review}
        onSave={onSave}
        onRefresh={onRefresh}
        onClose={() => setReview(null)}
        onComplete={() => setCompleted(true)}
      />
    )
  if (onRetry)
    return (
      <View style={styles.group}>
        <Text tone="muted">{t('budgetSuggestions.unavailable')}</Text>
        <Button label={t('common.retry')} variant="secondary" onPress={onRetry} />
      </View>
    )
  const offers = offersFor(budget, suggestions)
  if (!offers.length) return null
  return <Button label={t('budgetSuggestions.title')} variant="outline" onPress={() => setReview({ budget, offers })} />
}

function ReviewSheet({
  budget,
  offers,
  onSave,
  onRefresh,
  onClose,
  onComplete,
}: Review &
  Pick<Props, 'onSave' | 'onRefresh'> & {
    onClose: () => void
    onComplete: () => void
  }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const currency = budget.currencyCode
  const formatMoney = useFormatMoney()
  const money = (value: number) => formatMoney(value, { currency, locale })
  const { hidden, toggle } = usePrivacyMode()
  const decimals = currencyDecimals(currency)
  const [selected, setSelected] = useState(() => new Set<number>())
  const [edits, setEdits] = useState<Record<number, string>>({})
  const [saved, setSaved] = useState(() => new Set<number>())
  const [failure, setFailure] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const flight = useRef(false)
  const rows = offers.map((offer) => {
    const input = edits[offer.id] ?? formatNumber(offer.suggested, locale, { useGrouping: false, maximumFractionDigits: decimals })
    const parsed = parseExactNumberInput(input, locale, decimals)
    const amount = parsed !== null && parsed > 0 ? parsed : null
    return { ...offer, input, amount, checked: selected.has(offer.id) }
  })
  const changes = rows.filter((row) => row.checked && row.amount !== row.rawAmount && !saved.has(row.id))
  const total = rows.reduce(
    (sum, row) =>
      row.checked && row.amount !== null ? sum + normalizePlannedMonthly(row.amount, row.recurrence) - row.budgeted : sum,
    budget.totals.budgeted,
  )
  const all = rows.every((row) => row.checked)
  const invalid = changes.some((row) => row.amount === null)

  const valid = !hidden && changes.length > 0 && !invalid
  const close = useDiscardOnClose({ dirty: rows.some((row) => row.checked && !saved.has(row.id)), busy: pending, onClose })
  const save = async () => {
    if (flight.current || !valid) return
    flight.current = true
    setPending(true)
    setFailure(null)
    try {
      // A lost response may have committed. Re-read before an explicit retry and never
      // replay a confirmed change or replace a different edit made in the meantime.
      const current = await onRefresh()
      if (!current) {
        setFailure(t('budgetSuggestions.unavailable'))
        return
      }
      const leaves = new Map(current.categories.flatMap((group) => group.children.map((child) => [child.id, child] as const)))
      const writes: CategoryChange[] = []
      const onSaved = (id: number) => setSaved((previous) => new Set(previous).add(id))
      for (const row of changes) {
        const child = leaves.get(row.id)
        if (
          !child ||
          current.id !== budget.id ||
          current.currencyCode !== currency ||
          current.year !== budget.year ||
          current.month !== budget.month ||
          child.recurrence !== row.recurrence ||
          (child.rawAmount !== row.rawAmount && (!failure || child.rawAmount !== row.amount))
        ) {
          setFailure(t('budgetSuggestions.changed'))
          return
        }
        if (row.amount === null) return
        if (child.rawAmount !== row.amount) {
          writes.push({
            categoryId: row.id,
            value: { amount: row.amount, recurrency: row.recurrence, applyToFollowingMonths: false },
          })
        } else onSaved(row.id)
      }
      if (writes.length) await onSave({ changes: writes, onSaved })
    } catch (error) {
      setFailure(t(`budgetCategory.failures.${classifyBudgetCategoryWriteFailure(error)}`))
      return
    } finally {
      flight.current = false
      setPending(false)
    }
    onComplete()
    captureAnalyticsEvent('budget_suggestions_completed')
  }

  return (
    <Sheet
      visible
      title={t('budgetSuggestions.title')}
      closeLabel={pending ? undefined : t('common.cancel')}
      onClose={() => void close()}
      footer={
        <>
          <Text variant="bodyStrong">{t('budgetSuggestions.total')}</Text>
          <Text variant="amountLarge">{invalid ? '—' : money(total)}</Text>
          {failure ? (
            <Text accessibilityRole="alert" tone="destructive">
              {failure}
            </Text>
          ) : null}
          {hidden ? (
            <Button block label={t('privacy.show')} onPress={toggle} />
          ) : (
            <Button
              block
              label={failure ? t('common.retry') : t('common.save')}
              disabled={!valid || pending}
              loading={pending}
              onPress={() => void save()}
            />
          )}
        </>
      }
    >
      <Text tone="muted">{t('budgetSuggestions.description', { months: 3 })}</Text>
      <Text>{t('budgetSuggestions.scope')}</Text>
      <Button
        label={t(all ? 'budgetSuggestions.clear' : 'budgetSuggestions.all')}
        variant="link"
        disabled={pending}
        onPress={() => setSelected(all ? new Set(saved) : new Set(rows.map((row) => row.id)))}
      />
      {rows.map((row) => {
        const perPeriod = (value: number) => t(`budgetCategory.suggestionPeriod.${row.recurrence}`, { amount: money(value) })
        const current = `${t('budgetSuggestions.current')} · ${perPeriod(row.rawAmount)}`
        const suggested = t('budgetCategory.suggestionLabel', { amount: perPeriod(row.suggested) })
        const done = saved.has(row.id)
        return (
          <View key={row.id}>
            <Choice
              row={row}
              current={current}
              suggested={suggested}
              done={done}
              disabled={pending || done}
              onPress={() => {
                const next = new Set(selected)
                if (row.checked) next.delete(row.id)
                else next.add(row.id)
                setSelected(next)
              }}
            />
            {row.checked && !hidden ? (
              <FormTextRow
                label={t('budgetCategory.amount')}
                accessibilityLabel={`${row.name}, ${t('budgetCategory.amount')}`}
                value={row.input}
                editable={!pending && !done}
                keyboardType="decimal-pad"
                error={row.amount === null ? t('budgetCategory.amountHint') : null}
                onChangeText={(value) => setEdits((previous) => ({ ...previous, [row.id]: value }))}
              />
            ) : null}
          </View>
        )
      })}
    </Sheet>
  )
}

function Choice({
  row,
  current,
  suggested,
  done,
  disabled,
  onPress,
}: {
  row: Review['offers'][number] & { checked: boolean }
  current: string
  suggested: string
  done: boolean
  disabled: boolean
  onPress: () => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: row.checked, disabled }}
      accessibilityLabel={[row.name, current, suggested, done && t('budgetSuggestions.saved')].filter(Boolean).join(', ')}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.row,
        { borderTopColor: palette.border },
        pressed && { backgroundColor: palette.muted },
        focused && { outlineColor: palette.ring, outlineWidth: 2 },
      ]}
    >
      <EntityMark icon={{ name: row.icon, bgColor: row.bgColor, textColor: row.textColor }} size="sm" />
      <View style={styles.copy}>
        <Text variant="bodyStrong">{row.name}</Text>
        <Text tone="muted" variant="amountSmall">
          {current}
        </Text>
        <Text variant="amount">{suggested}</Text>
        {done ? <Text variant="label">{t('budgetSuggestions.saved')}</Text> : null}
      </View>
      <View
        style={[
          styles.check,
          {
            borderColor: row.checked ? palette.primary : palette.input,
            backgroundColor: row.checked ? palette.primary : 'transparent',
          },
        ]}
      >
        {row.checked ? <Icon name="check" color={palette.primaryForeground} size={themeTokens.size.iconSmall} /> : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  group: { gap: themeTokens.spacing[2] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: themeTokens.touchTarget.minimum,
    gap: themeTokens.spacing[3],
    paddingVertical: themeTokens.spacing[3],
    borderTopWidth: 1,
  },
  copy: { flex: 1, gap: themeTokens.spacing[1] },
  check: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderRadius: themeTokens.radius.sm,
  },
})
