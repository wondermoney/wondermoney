import { budgetReview, onBudgetReviewExpiry } from '@wondermoney/shared/budget-recurrence'
import { useRouter } from 'expo-router'
import { useEffect, useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { EntityMark } from '@/components/ui/entity-mark'
import { IconButton } from '@/components/ui/icon-button'
import { Text } from '@/components/ui/text'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { usePlanningReview } from '@/lib/telemetry/use-planning-review'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { useBudgetMove } from './budget-move'
import { useBudgetReview } from './use-budget-review'
import { BudgetCategoryEditor } from './budget-category-editor'
import { FigurePhrase } from './budget-parts'
import type { BudgetCategoryWrite, BudgetSuggestionDto } from './budgets-contract'
import type { BudgetCategoryChildViewModel, BudgetViewModel } from './budgets-view-model'

type Props = {
  budget: BudgetViewModel
  pending: boolean
  suggestions?: ReadonlyMap<number, BudgetSuggestionDto>
  onSave: (id: number, value: BudgetCategoryWrite) => Promise<void>
}

export function BudgetOverrunReview(props: Props) {
  const { budget } = props
  const current = useBudgetReview(budget)
  if (!current) return null
  const { review, scope } = current
  return <Review key={`${scope}.${review.line.id}.${review.canEdit}`} {...props} scope={scope} review={review} />
}

function Review({ budget, scope, review, pending, suggestions, onSave }: Props & {
  scope: string
  review: NonNullable<ReturnType<typeof budgetReview<BudgetCategoryChildViewModel>>>
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const palette = usePalette()
  const router = useRouter()
  const formatMoney = useFormatMoney()
  const currency = budget.currencyCode
  const money = (value: number) => formatMoney(value, { currency, locale })
  const { line, over, expiresAt, range, canEdit } = review
  const move = useBudgetMove(line.id)
  const [editing, setEditing] = useState<{ saved: () => void } | null>(null)
  const [expired, setExpired] = useState(false)
  useEffect(() => onBudgetReviewExpiry(expiresAt, () => setExpired(true)), [expiresAt])
  const { loaded, dismissed, dismiss } = useTimedDismissal(scope, 32 * 86_400_000)
  const { review: tracking, onLayout } = usePlanningReview('budget_overrun', loaded && !dismissed && !expired, !!editing)
  const accounts = budget.accounts.map(a => a.id).join(',')
  useLayoutEffect(() => tracking.cancel, [tracking, accounts, currency, line.rawAmount, line.recurrence, line.rolloverEnabled, line.adjustment])
  if (!loaded || dismissed || expired) return null

  if (editing && canEdit) {
    return <BudgetCategoryEditor
      child={line} currency={currency} locale={locale} palette={palette} pending={pending}
      year={budget.year} month={budget.month} suggestion={suggestions?.get(line.id)}
      review={{ ...line, currency, totalPlanned: budget.totals.budgeted, incomes: budget.incomes, goals: budget.goalContributions?.amount ?? 0, expiresAt }}
      onSave={async value => {
        await onSave(line.id, value)
        // Copying the plan forward as it is leaves this month's overspend where it was.
        if ((value.amount ?? line.rawAmount) !== line.rawAmount || (value.recurrency ?? line.recurrence) !== line.recurrence || value.rolloverEnabled !== undefined || value.adjustment !== undefined) {
          editing.saved()
        }
      }}
      onCancel={() => { tracking.cancel(); setEditing(null) }}
    />
  }

  return (
    <View onLayout={onLayout} style={[styles.review, { borderColor: palette.border }]}>
      <View style={styles.body}>
        <View style={styles.row}>
          <EntityMark icon={{ name: line.icon, bgColor: line.bgColor, textColor: line.textColor }} size="sm" />
          <Text variant="bodyStrong" style={styles.name}>{line.name}</Text>
          <FigurePhrase over phrase={slot => t('budgetPage.amountOver', { money: slot })} figure={money(over)} />
        </View>
        <Text tone="muted">{t('budgetReview.spent')} <Text variant="amount">{money(line.spent)}</Text></Text>
        <Text tone="muted">{t('budgetReview.available')} <Text variant="amount">{money(line.planned)}</Text></Text>
        {line.rolledOver !== 0 ? (
          <FigurePhrase size="label" over={line.rolledOver < 0} figure={money(Math.abs(line.rolledOver))}
            phrase={amount => t(line.rolledOver < 0 ? 'budgetMonth.rolledOverOverspent' : 'budgetMonth.rolledOverSurplus', { amount })} />
        ) : null}
        {line.adjustment !== 0 ? (
          <FigurePhrase size="label" figure={money(Math.abs(line.adjustment))}
            phrase={amount => t(line.adjustment < 0 ? 'budgetAdjustment.lineOut' : 'budgetAdjustment.lineIn', { amount })} />
        ) : null}
        {canEdit && move ? <Button label={t('budgetMove.title')} variant="secondary" disabled={pending} onPress={move} /> : null}
        <View style={styles.row}>
          {canEdit ? <Button label={t('budgetReview.review')} variant="secondary" disabled={pending} onPress={() => setEditing({ saved: tracking.open(expiresAt) })} /> : null}
          <Button label={t('budgetReview.spending')} variant="link" disabled={pending} onPress={() => {
            tracking.transactions()
            router.push({
              pathname: '/accounts/transactions',
              params: { ...range, categoryKeys: String(line.id), accountKeys: accounts },
            })
          }} />
        </View>
      </View>
      <IconButton icon="x" accessibilityLabel={t('budgetReview.dismiss')} onPress={() => { tracking.dismiss(); dismiss() }} />
    </View>
  )
}

const styles = StyleSheet.create({
  review: { flexDirection: 'row', alignItems: 'flex-start', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: themeTokens.spacing[4], gap: themeTokens.spacing[2] },
  body: { flex: 1, gap: themeTokens.spacing[1] },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[2] },
  name: { flexShrink: 1 },
})
