import { roundDownToCurrency, smallestAmount } from '@wondermoney/shared/budget-recurrence'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Modal } from '@/components/ui/modal'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { transactionTitle } from '@/features/transactions/transaction-title'
import type { TransactionViewModel } from '@/features/transactions/transactions-view-model'
import { ApiError, mayHaveBeenSaved } from '@/lib/api/errors'
import { maybeSaved, useSaveCheck } from '@/lib/api/use-save-check'
import { parseExactNumberInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { useChangedSinceOpening, useChangedSinceSent, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { fundableAmounts, stillFundable } from './fundable-amounts'
import type { GoalListItemDto } from './goals-contract'
import { useFundFromGoal } from './use-fund-from-goal'
import { useGoalLeftToPay } from './use-goal-left-to-pay'
import { classifyGoalWriteFailure } from './use-goal-mutations'
import { useGoals } from './use-goals'

/** "EUR or USD", or a plain list where the engine lacks Intl.ListFormat. */
function formatCurrencies(currencies: readonly string[], locale: string): string {
  if (typeof Intl.ListFormat !== 'function') return currencies.join(', ')
  return new Intl.ListFormat(locale, { type: 'disjunction' }).format(currencies)
}

export type FundFromGoalScreenProps = Readonly<{
  /** Money out (`canFundFromGoal`). */
  transaction: TransactionViewModel
  locale: string
  onClose: () => void
  /** Leaves for the goals, when there is none to pay from. */
  onOpenGoals: () => void
}>

/**
 * "Fund transaction from goal": which goal pays and how much, in the goal's currency. Full screen,
 * opened from an expense's details. The choices, limits and refusals are web's
 * (`FundTransactionFromGoalDialog`).
 */
export function FundFromGoalScreen({ transaction, locale, onClose, onOpenGoals }: FundFromGoalScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const query = useGoals()
  const fund = useFundFromGoal()
  const saveCheck = useSaveCheck()
  const [chosenId, setChosenId] = useState<number | null>(null)
  const [amount, setAmount] = useState('')
  const [refusal, setRefusal] = useState<Readonly<{ field: 'amount' | 'goal' | 'form'; message: string }> | null>(null)

  const whole = useMemo(() => fundableAmounts(transaction), [transaction])
  const isConvertible = whole.length > 0
  const left = useGoalLeftToPay(transaction.id, { enabled: isConvertible })
  const amounts = useMemo(() => stillFundable(whole, left.data?.amounts), [left.data, whole])
  const isPaid = isConvertible && amounts.every(({ max }) => max <= 0)
  const payableBy = ({ currencyCode }: GoalListItemDto) => amounts.find(({ currency }) => currency === null || currency === currencyCode)
  const openGoals = (query.data?.goals ?? []).filter(({ status }) => status === 'active' || status === 'paused')
  const goals = openGoals.filter(payableBy)
  const goal = goals.find(({ goalKey }) => goalKey === chosenId) ?? goals.find(({ status }) => status === 'active') ?? goals[0]
  const currency = goal?.currencyCode ?? ''
  const limit = goal ? Math.max(0, Math.min(payableBy(goal)?.max ?? 0, goal.summary.availableAmount)) : 0
  const money = (value: number, code: string) => formatMoney(roundDownToCurrency(value, code), { locale, currency: code })
  const typed = parseExactNumberInput(amount, locale, 4)

  const amountError = (() => {
    if (!goal || amount.trim() === '') return null
    if (typed === null || typed <= 0) return t('goals.fundTransaction.amountPositive')
    if (typed > limit) return t('goals.fundTransaction.amountMax', { amount: money(limit, currency) })
    return typed === roundDownToCurrency(typed, currency) ? null : t('goalDetail.reserve.failures.validation', { amount: money(smallestAmount(currency), currency) })
  })()

  const fields = [chosenId, amount]
  const changed = useChangedSinceOpening(fields)
  const unsent = useChangedSinceSent(fields, maybeSaved(saveCheck))
  const close = useDiscardOnClose({ dirty: changed && unsent, busy: fund.isPending, onClose })
  const canSave = goal !== undefined && !query.isInitialFailure && typed !== null && amountError === null && !fund.isPending

  const refused = (error: unknown, code: string): typeof refusal => {
    if (error instanceof ApiError && error.serverCode === 'goal_currency_not_payable') {
      return { field: 'goal', message: t('goals.fundTransaction.wrongCurrency', { currency: code }) }
    }
    if (error instanceof ApiError && error.serverCode === 'goal_funding_exceeds_transaction' && error.max !== undefined) {
      return { field: 'amount', message: error.max > 0 ? t('goals.fundTransaction.exceeds', { amount: money(error.max, error.currency ?? code) }) : t('goals.fundTransaction.nothingLeft') }
    }
    return { field: 'form', message: t(`goalDetail.writeFailures.${classifyGoalWriteFailure(error)}`) }
  }

  const save = async () => {
    if (!canSave || !goal || typed === null) return
    setRefusal(null)
    // The goal shown as chosen stays the one it is sent for, also when the list changes meanwhile.
    setChosenId(goal.goalKey)
    const payment = { amount: typed, goalId: goal.goalKey, transactionId: transaction.id }
    try {
      await saveCheck.watch(() => fund.mutateAsync(payment), () => fund.isSaved(payment))
      onClose()
    } catch (error) {
      if (!mayHaveBeenSaved(error)) setRefusal(refused(error, goal.currencyCode))
      // Something else was paid since the form opened.
      if (error instanceof ApiError && error.serverCode === 'goal_funding_exceeds_transaction') void left.refetch()
    }
  }

  const nothingLeft = left.data?.isComplete ? 'goals.fundTransaction.paid' : 'goals.fundTransaction.nothingLeft'
  const description = !isConvertible ? 'goals.fundTransaction.noAmount' : isPaid ? nothingLeft : 'goals.fundTransaction.description'
  // Only the first time: reading it again must not take the form away.
  const isReadingLeft = left.isFetching && !left.isFetched
  return (
    <Modal animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen" visible>
      <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={fund.isPending}
          closeLabel={t('transactions.close')}
          onClose={() => void close()}
          onSave={goals.length > 0 && !isPaid ? () => void save() : undefined}
          saveCheck={saveCheck}
          saveDisabled={!canSave}
          saveLabel={t('goals.fundTransaction.submit')}
          saving={fund.isPending}
          testID="fund-from-goal"
          title={t('goals.fundTransaction.title')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          <Text variant="metaStrong">{transactionTitle(transaction, t) ?? t('transactions.unnamed')}</Text>
          <Text tone="muted" variant="meta">{t(description)}</Text>
          {!isConvertible || isPaid ? null : query.isPending || isReadingLeft ? (
            <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('goals.loading')}</Text>
          ) : query.isInitialFailure ? (
            <>
              <Text accessibilityRole="alert" tone="muted" variant="meta">{t('goals.errorTitle')}</Text>
              <Button label={t('common.retry')} onPress={() => void query.refetch()} style={styles.hug} variant="outline" />
            </>
          ) : openGoals.length === 0 ? (
            <>
              <Text tone="muted" variant="meta">{t('goals.fundTransaction.noGoals')}</Text>
              <Button label={t('goals.create')} onPress={onOpenGoals} style={styles.hug} variant="outline" />
            </>
          ) : goal ? (
            <FormGroup>
              <FormSelectRow
                disabled={fund.isPending}
                error={refusal?.field === 'goal' ? refusal.message : null}
                label={t('goals.fundTransaction.goal')}
                onChange={(goalId) => { setRefusal(null); setChosenId(goalId) }}
                options={goals.map((item) => ({ value: item.goalKey, label: amounts.length > 1 ? `${item.name} · ${item.currencyCode}` : item.name }))}
                placeholder={t('goals.fundTransaction.chooseGoal')}
                value={goal.goalKey}
              />
              <FormTextRow
                editable={!fund.isPending}
                error={refusal?.field === 'amount' ? refusal.message : amountError}
                hint={t('goals.fundTransaction.max', { amount: money(limit, currency) })}
                keyboardType="decimal-pad"
                label={amounts.length > 1 ? `${t('goalDetail.reserve.amount')} (${currency})` : t('goalDetail.reserve.amount')}
                onChangeText={(value) => { setRefusal(null); setAmount(value) }}
                placeholder="0"
                value={amount}
              />
            </FormGroup>
          ) : null}
          {isConvertible && !isPaid && goals.length < openGoals.length ? (
            <Text tone="muted" variant="label">{t('goals.fundTransaction.currencies', { currencies: formatCurrencies(amounts.flatMap((item) => item.currency ?? []), locale) })}</Text>
          ) : null}
          {refusal?.field === 'form' ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{refusal.message}</Text> : null}
        </FormScrollView>
      </FullScreenSafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[4], ...paddedPageColumn },
  hug: { alignSelf: 'flex-start' },
})
