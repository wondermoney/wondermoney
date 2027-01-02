import { incomePayment, monthlyIncomeAmount } from '@wondermoney/shared/budget-recurrence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { mayHaveBeenSaved } from '@/lib/api/errors'
import { maybeSaved, useSaveCheck } from '@/lib/api/use-save-check'
import { formatNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'
import { formatMoneyForDisplay } from '@/lib/formatters/money-display'
import { useChangedSinceOpening, useChangedSinceSent, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { budgetIncomeWriteSchema, type BudgetIncomeWrite, type BudgetRecurrence } from './budgets-contract'
import { occurrencesPerYear, type BudgetIncomeViewModel } from './budgets-view-model'
import { classifyBudgetIncomeFailure, type BudgetIncomeFailure } from './use-budget-income-mutation'

const ONE_TIME = 'ONE_TIME'
type Cadence = BudgetRecurrence | typeof ONE_TIME
const CADENCES: readonly BudgetRecurrence[] = ['MONTHLY', 'MONTHLY_14', 'QUARTERLY', 'BI_ANNUALLY', 'ANNUALLY']

export type BudgetIncomeViewState =
  | { status: 'loading' | 'error' | 'not-found' }
  /** `income` is null to add one. */
  | { status: 'ready'; income: BudgetIncomeViewModel | null; currency: string; budgetMonth: number }

type Props = Readonly<{
  state: BudgetIncomeViewState
  pending: boolean
  /** Something differs from what the form opened with. An income that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetry: () => void | Promise<void>
  /** `changes`: what the person changed of an income the budget has; nothing for a new one. */
  onSave: (income: BudgetIncomeWrite, changes?: Partial<BudgetIncomeWrite>) => Promise<void>
  /** Whether the budget has this income now, read from the server. */
  isSaved: (income: BudgetIncomeWrite) => Promise<boolean>
  onDelete: () => Promise<void>
}>

/** Adds one of a budget's incomes, or changes or deletes it. */
export function BudgetIncomeScreen(props: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { state, onBack, onRetry } = props
  if (state.status === 'ready') return <IncomeForm key={state.income?.id ?? 'new'} {...props} budgetMonth={state.budgetMonth} currency={state.currency} income={state.income} />
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('common.close')} onClose={onBack} title={t('budgetIncome.title')} />
      <View style={styles.center}>
        {state.status === 'loading'
          ? <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('loading')}</Text>
          : (
            <>
              <Text tone="muted" variant="body">{t(state.status === 'not-found' ? 'budgetIncome.failures.not-found' : 'budgetIncome.loadError')}</Text>
              {state.status === 'error' ? <Button label={t('common.retry')} onPress={() => void onRetry()} /> : null}
            </>
          )}
      </View>
    </SafeAreaView>
  )
}

function IncomeForm({ income, currency, budgetMonth, pending, onDirtyChange, onBack, onSave, isSaved, onDelete }: Omit<Props, 'state' | 'onRetry'> & Readonly<{ income: BudgetIncomeViewModel | null; currency: string; budgetMonth: number }>) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const recurrence = income?.recurrence ?? 'MONTHLY'
  const [name, setName] = useState(income?.name ?? '')
  const [amount, setAmount] = useState(income ? formatNumberInput(incomePayment(income.amount, occurrencesPerYear[recurrence], currency), locale) : '')
  const [cadence, setCadence] = useState<Cadence>(income?.oneTimeMonth != null ? ONE_TIME : recurrence)
  const [failure, setFailure, turn] = useRefusal<BudgetIncomeFailure>()
  const saveCheck = useSaveCheck()
  const changed = useChangedSinceOpening([name, amount, cadence])
  const unsent = useChangedSinceSent([name, amount, cadence], maybeSaved(saveCheck))
  useReportDirty(changed && unsent, onDirtyChange)

  const payment = parseNumberInput(amount, locale)
  const isRecurrent = cadence !== ONE_TIME
  const typed = {
    name: name.trim(),
    amount: payment === null ? null : monthlyIncomeAmount(payment, isRecurrent ? occurrencesPerYear[cadence] : null, currency),
    isRecurrent,
    recurrency: cadence,
    ...(!isRecurrent && { oneTimeMonth: budgetMonth }),
  }
  const parsed = budgetIncomeWriteSchema.safeParse(typed)
  // What the server may hold, as far as the form knows: what it opened with, and any save that ended
  // without an answer, which may have arrived. So a value put back after such a save is sent.
  const [known, setKnown] = useState([typed])
  const amountError = amount !== '' && !parsed.success && parsed.error.issues.some(({ path }) => path[0] === 'amount') ? t('budgetIncome.amountError') : null

  const attempt = async (write: () => Promise<void>) => {
    if (pending) return
    setFailure(null)
    try {
      await write()
    } catch (error) {
      setFailure(classifyBudgetIncomeFailure(error))
    }
  }
  // Changing an income sets what it is, so it can be sent again; a new one would be added twice.
  const save = async (value: BudgetIncomeWrite) => {
    if (income) return attempt(() => onSave(value, changesOf(known, value)).catch((error: unknown) => {
      if (mayHaveBeenSaved(error)) setKnown((before) => [...before, typed])
      throw error
    }))
    if (pending) return
    setFailure(null)
    try {
      await saveCheck.watch(() => onSave(value), () => isSaved(value))
    } catch (error) {
      if (!mayHaveBeenSaved(error)) setFailure(classifyBudgetIncomeFailure(error))
    }
  }
  const confirmDelete = () => Alert.alert(t('budgetIncome.deleteTitle', { name: income?.name ?? '' }), t('budgetIncome.deleteMessage'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('budgetIncome.delete'), style: 'destructive', onPress: () => void attempt(onDelete) },
  ])

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={() => { if (parsed.success) void save(parsed.data) }}
        saveDisabled={pending || !parsed.success}
        saveLabel={t('budgetIncome.save')}
        saving={pending}
        saveCheck={saveCheck}
        title={t(income ? 'budgetIncome.editTitle' : 'budgetCreate.income.add')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {failure ? <Notice key={turn} scrollIntoView message={t(`budgetIncome.failures.${failure}`)} tone="destructive" /> : null}
          <FormGroup>
            <FormTextRow key="name" editable={!pending} label={t('budgetCreate.income.name')} maxLength={100} onChangeText={setName} value={name} />
            <FormTextRow key="amount" editable={!pending} error={amountError} keyboardType="decimal-pad" label={t('budgetCreate.income.amount')} onChangeText={setAmount} placeholder={formatMoneyForDisplay(0, { locale, currency }, false)} value={amount} />
            <FormSelectRow<Cadence>
              key="recurrence"
              disabled={pending}
              label={t('budgetCreate.income.recurrence')}
              onChange={setCadence}
              options={[...CADENCES.map((value) => ({ value, label: t(`budgetMonth.recurrence.${value}`) })), { value: ONE_TIME, label: t('budgetCreate.income.oneTime') }]}
              placeholder={t('transactionCreate.choose')}
              value={cadence}
            />
          </FormGroup>
          <Text tone="muted" variant="meta">{t(isRecurrent ? 'budgetIncome.helper' : 'budgetIncome.oneTimeHelper')}</Text>
          {income ? <View style={styles.actions}><Button disabled={pending} icon="trash" label={t('budgetIncome.delete')} onPress={confirmDelete} variant="destructive-quiet" /></View> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/**
 * Only what the person changed: a save puts back nothing that someone else changed since. The
 * amount and the frequency go together, as the monthly amount is worked out of both.
 */
function changesOf(known: readonly Readonly<{ name: string; amount: number | null; isRecurrent: boolean; recurrency?: string }>[], { name, ...pay }: BudgetIncomeWrite): Partial<BudgetIncomeWrite> {
  return {
    ...(known.every((saved) => saved.name === name) ? {} : { name }),
    ...(known.every((saved) => saved.amount === pay.amount && saved.isRecurrent === pay.isRecurrent && saved.recurrency === pay.recurrency) ? {} : pay),
  }
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  center: { flex: 1, alignItems: 'flex-start', justifyContent: 'center', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  actions: { flexDirection: 'row', marginTop: themeTokens.spacing[4] },
})
