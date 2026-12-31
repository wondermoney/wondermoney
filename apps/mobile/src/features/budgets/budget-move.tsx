import {
  type BudgetMoveOption, type BudgetMoveRequest, budgetMoveOptions, budgetMoveRequest,
  currencyDecimals, onBudgetReviewExpiry, previewBudgetMove,
} from '@wondermoney/shared/budget-recurrence'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { ApiError } from '@/lib/api/errors'
import { formatNumberInput, parseExactNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'

import type { BudgetViewModel } from './budgets-view-model'
import { useBudgetReview } from './use-budget-review'

type MoveAction = (target: number) => (() => void) | undefined
const MoveContext = createContext<MoveAction>(() => undefined)

export function useBudgetMove(categoryKey: number) {
  return useContext(MoveContext)(categoryKey)
}

type Props = {
  budget: BudgetViewModel
  pending: boolean
  onMove: (body: BudgetMoveRequest) => Promise<void>
}

export function BudgetMoveProvider({ children, ...props }: Props & { children: ReactNode }) {
  const { budget, pending } = props
  const current = useBudgetReview(budget)
  const [target, setTarget] = useState<{ key: number; scope: string } | null>(null)
  const [expired, setExpired] = useState(false)
  const expiresAt = current?.review.expiresAt
  useEffect(() => expiresAt ? onBudgetReviewExpiry(expiresAt, () => setExpired(true)) : undefined, [expiresAt])
  const lines = current?.review.canEdit && !expired
    ? budget.categories.flatMap(group => group.children.filter(line => line.recurrence === 'MONTHLY').map(line => ({
        categoryKey: line.id, name: line.name, planned: line.rawAmount, spent: line.spent, rolledOver: line.rolledOver,
      })))
    : []
  const options = (key: number) => budgetMoveOptions(lines, key, budget.currencyCode)
  const choices = target && current?.scope === target.scope ? options(target.key) : []
  const action: MoveAction = key => current && !pending && options(key).length ? () => setTarget({ key, scope: current.scope }) : undefined
  return (
    <MoveContext.Provider value={action}>
      {children}
      {target ? <MoveSheet {...props} options={choices} onClose={() => setTarget(null)} /> : null}
    </MoveContext.Provider>
  )
}

function MoveSheet({ budget, options, pending, onMove, onClose }: Props & { options: BudgetMoveOption[]; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const formatMoney = useFormatMoney()
  const money = (value: number) => formatMoney(value, { currency: budget.currencyCode, locale })
  const flight = useRef(false)
  const [selection, setSelection] = useState(options[0]?.source.categoryKey)
  const [draft, setDraft] = useState<string | null>(null)
  const [failure, setFailure] = useState<'stale' | 'failed' | null>(null)
  const choice = options.find(o => o.source.categoryKey === selection)
  // Never apply the draft to a different source after a background refresh.
  useEffect(() => {
    if (!choice) onClose()
  }, [choice, onClose])
  if (!choice) return null
  const text = draft ?? formatNumberInput(choice.amount, locale)
  const amount = parseExactNumberInput(text, locale, currencyDecimals(budget.currencyCode))
  const preview = amount === null ? null : previewBudgetMove(choice, amount)
  const save = async () => {
    if (!preview || amount === null || flight.current || pending) return
    flight.current = true
    try {
      await onMove(budgetMoveRequest(choice, amount, budget.periodStartDay))
      onClose()
    } catch (error) {
      setFailure(error instanceof ApiError && error.status === 409 ? 'stale' : 'failed')
      setDraft(null)
    } finally {
      flight.current = false
    }
  }

  return (
    <Sheet
      visible
      title={t('budgetMove.title')}
      closeLabel={pending ? undefined : t('common.cancel')}
      onClose={() => { if (!flight.current) onClose() }}
      footer={(
        <>
          {failure ? <Text accessibilityRole="alert" tone="destructive">{t(`budgetMove.${failure}`)}</Text> : null}
          <Button block label={t('budgetMove.submit')} disabled={!preview || pending} onPress={() => void save()} />
        </>
      )}
    >
      <View style={styles.body}>
        <Text tone="muted">{t('budgetMove.help')}</Text>
        <Text variant="bodyStrong">{t('budgetMove.to')} · {choice.target.name}</Text>
        <FormGroup>
          <FormSelectRow
            label={t('budgetMove.from')}
            placeholder={t('budgetMove.from')}
            disabled={pending}
            value={choice.source.categoryKey}
            options={options.map(o => ({ value: o.source.categoryKey, label: `${o.source.name} · ${money(o.limit)}` }))}
            onChange={value => { setSelection(value); setDraft(null) }}
          />
          <FormTextRow
            label={t('budgetMove.amount')}
            accessibilityLabel={t('budgetMove.amount')}
            keyboardType="decimal-pad"
            value={text}
            onChangeText={setDraft}
            editable={!pending}
            hint={`${t('budgetMove.limit')} · ${money(choice.limit)}`}
            error={preview ? null : t('budgetMove.invalid')}
          />
        </FormGroup>
        {preview ? ([
          [choice.source, preview.sourcePlan, preview.sourceLeft],
          [choice.target, preview.targetPlan, preview.targetLeft],
        ] as const).map(([row, plan, left]) => (
          <View key={row.categoryKey}>
            <Text variant="bodyStrong">{row.name}</Text>
            <Text>{t('budgetMove.plan')} · <Text variant="amount">{money(plan)}</Text></Text>
            <Text>{t('budgetMove.left')} · <Text variant="amount">{money(left)}</Text></Text>
          </View>
        )) : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({ body: { gap: themeTokens.spacing[4] } })
