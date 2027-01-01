import {
  type BudgetMoveOption, type BudgetMoveRequest, budgetMoveOptions, budgetMoveRequest,
  currencyDecimals, onBudgetReviewExpiry, previewBudgetMove,
} from '@wondermoney/shared/budget-recurrence'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { SaveCheckNotice } from '@/components/ui/save-check-notice'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { useSaveCheck } from '@/lib/api/use-save-check'
import { formatNumberInput, parseExactNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'

import type { BudgetViewModel } from './budgets-view-model'
import { useBudgetReviewState } from './use-budget-review'

type MoveAction = (target: number) => (() => void) | undefined
const MoveContext = createContext<MoveAction>(() => undefined)

export function useBudgetMove(categoryKey: number) {
  return useContext(MoveContext)(categoryKey)
}

type Props = {
  /** This month's complete figures, the last ones read when a refresh failed. Null without any. */
  budget: BudgetViewModel | null
  pending: boolean
  onMove: (body: BudgetMoveRequest) => Promise<void>
  /** Reads this month again; null when it could not be read. */
  onReadAgain: () => Promise<BudgetViewModel | null>
}

/**
 * Offers the move to everything inside. Without a `budget` or `offered` only the offer goes: the
 * screen below stays mounted, and so does an open form.
 */
export function BudgetMoveProvider({ children, offered, ...props }: Props & { children: ReactNode; offered: boolean }) {
  const { budget, pending } = props
  const { concealed, settled, current } = useBudgetReviewState(budget)
  const [target, setTarget] = useState<{ key: number; name: string; scope: string } | null>(null)
  const [expired, setExpired] = useState<number | null>(null)
  const expiresAt = current?.review.expiresAt
  useEffect(() => expiresAt ? onBudgetReviewExpiry(expiresAt, () => setExpired(expiresAt)) : undefined, [expiresAt])
  // Someone made a viewer keeps the form they have open: the refused save says why.
  const editable = budget && current && (current.review.canEdit || target) && current.review.expiresAt !== expired ? { budget, scope: current.scope } : null
  const lines = editable
    ? editable.budget.categories.flatMap(group => group.children.filter(line => line.recurrence === 'MONTHLY').map(line => ({
        categoryKey: line.id, name: line.name, planned: line.rawAmount, spent: line.spent, rolledOver: line.rolledOver, adjustment: line.adjustment,
      })))
    : []
  const options = (key: number) => editable ? budgetMoveOptions(lines, key, editable.budget.currencyCode) : []
  // Losing the right to see this plan closes the form. Changed figures never do: the form says what happened.
  if (target && (concealed || (current && current.scope !== target.scope))) setTarget(null)
  const action: MoveAction = key => {
    const name = options(key)[0]?.target.name
    if (!offered || !settled || pending || !editable || !current?.review.canEdit || name === undefined) return
    return () => setTarget({ key, name, scope: editable.scope })
  }
  return (
    <MoveContext.Provider value={action}>
      {children}
      {target ? <MoveSheet {...props} name={target.name} options={options(target.key)} onClose={() => setTarget(null)} /> : null}
    </MoveContext.Provider>
  )
}

function MoveSheet({ budget, name, options, pending, onMove, onReadAgain, onClose }: Props & { name: string; options: BudgetMoveOption[]; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const formatMoney = useFormatMoney()
  const flight = useRef(false)
  const [saving, setSaving] = useState(false)
  const [selection, setSelection] = useState(options[0]?.source.categoryKey)
  const [draft, setDraft] = useState<string | null>(null)
  const [failure, setFailure] = useState<'stale' | 'failed' | null>(null)
  // A refresh can drop the chosen source. The person picks the next one, never the form.
  const choice = options.find(o => o.source.categoryKey === selection)
  const currency = options[0]?.currency ?? ''
  const money = (value: number) => formatMoney(value, { currency, locale })
  const text = draft ?? (choice ? formatNumberInput(choice.amount, locale) : '')
  const amount = parseExactNumberInput(text, locale, currencyDecimals(currency))
  const preview = choice && amount !== null ? previewBudgetMove(choice, amount) : null
  const saveCheck = useSaveCheck()
  // After a failure that isn't a conflict the move may still have been saved, so "gone", which says
  // nothing was moved, never replaces it.
  const notice = saving || saveCheck.blocksSave ? null : choice || failure === 'failed' ? failure : options.length ? 'stale' : 'gone'
  const save = async () => {
    if (!budget || !choice || !preview || amount === null || flight.current || pending || saveCheck.blocksSave) return
    const request = budgetMoveRequest(choice, amount, budget.periodStartDay)
    // The refreshed figures already hold a move that arrived, so a second one would be accepted too.
    const isSaved = async () => {
      const month = await onReadAgain()
      if (!month) throw new Error('The month could not be read.')
      const planned = (key: number) => month.categories.flatMap(group => group.children).find(line => line.id === key)?.rawAmount
      const source = planned(request.source.categoryKey)
      const target = planned(request.target.categoryKey)
      const saved = source === preview.sourcePlan && target === preview.targetPlan
      if (saved) onClose()
      else if (source !== request.source.planned || target !== request.target.planned) {
        setFailure('stale')
        setDraft(null)
      }
      return saved
    }
    flight.current = true
    setSaving(true)
    setFailure(null)
    try {
      await saveCheck.watch(() => onMove(request), isSaved)
      onClose()
    } catch (error) {
      if (mayHaveBeenSaved(error)) return
      const conflict = error instanceof ApiError && error.status === 409
      setFailure(conflict ? 'stale' : 'failed')
      // On a conflict the figures the amount was typed for are gone. Show the new default.
      if (conflict) setDraft(null)
    } finally {
      flight.current = false
      setSaving(false)
    }
  }

  return (
    <Sheet
      visible
      title={t('budgetMove.title')}
      closeLabel={saving ? undefined : t('common.cancel')}
      onClose={() => { if (!flight.current) onClose() }}
      footer={(
        <>
          {notice ? <Text accessibilityRole="alert" tone="destructive">{t(`budgetMove.${notice}`)}</Text> : saving ? null : <SaveCheckNotice saveCheck={saveCheck} />}
          {options.length ? <Button block label={t('budgetMove.submit')} disabled={!preview || pending || saveCheck.blocksSave} loading={saving} onPress={() => void save()} /> : null}
        </>
      )}
    >
      <View style={styles.body}>
        <Text tone="muted">{t('budgetMove.help')}</Text>
        <Text variant="bodyStrong">{t('budgetMove.to')} · {name}</Text>
        {options.length ? (
          <FormGroup>
            <FormSelectRow
              label={t('budgetMove.from')}
              placeholder={t('budgetMove.choose')}
              disabled={pending || saving}
              value={choice?.source.categoryKey ?? null}
              options={options.map(o => ({ value: o.source.categoryKey, label: `${o.source.name} · ${money(o.limit)}` }))}
              onChange={value => { setSelection(value); setDraft(null) }}
            />
            {choice ? (
              <FormTextRow
                label={t('budgetMove.amount')}
                accessibilityLabel={t('budgetMove.amount')}
                keyboardType="decimal-pad"
                value={text}
                onChangeText={setDraft}
                editable={!pending && !saving}
                hint={`${t('budgetMove.limit')} · ${money(choice.limit)}`}
                error={preview ? null : t('budgetMove.invalid')}
              />
            ) : null}
          </FormGroup>
        ) : null}
        {choice && preview ? ([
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
