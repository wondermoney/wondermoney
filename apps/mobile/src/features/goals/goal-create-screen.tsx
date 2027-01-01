import { smallestAmount } from '@wondermoney/shared/budget-recurrence'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, StyleSheet, View } from 'react-native'

import { AmountEntry } from '@/components/ui/amount-entry'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { DateField } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { formatNumberInput } from '@/lib/formatters/decimal-input'
import { useChangedSinceOpening, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { formatMoneyForDisplay, useFormatMoney } from '@/lib/formatters/money-display'
import { usePalette } from '@/theme/use-palette'

import { goalCreateFitsCurrency, goalCreateWriteSchema, parseDebtInput, parseGoalTargetDate, parseLocalizedGoalMoney, type GoalCreateWrite } from './goals-contract'
import { tomorrow } from './goal-date'
import { GoalPriorityField, priorityLabel } from './goal-priority-field'
import type { GoalCreateFailure } from './use-create-goal'


export type GoalCreateScreenProps = Readonly<{
  /** The person's own currency, which the goal is kept in; undefined until it is known, and until then no decimals are judged. */
  currencyCode: string | undefined
  pending: boolean
  failure: GoalCreateFailure | null
  unknownPayload: Readonly<GoalCreateWrite> | null
  refreshingGoals: boolean
  goalsRefreshFailed: boolean
  confirmedGoalId: number | null
  detailState: 'idle' | 'loading' | 'unavailable'
  /** Something differs from what the form opened with. A goal that is or may be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onSubmit: (payload: GoalCreateWrite) => Promise<void>
  onRefreshGoals: () => Promise<void>
  /** Once the goals were read after one without an answer. The form keeps what was typed. */
  onCreateAnother?: () => void
  onRetryDetails: () => Promise<void>
}>

/**
 * Create goal, as a calm-structure flow: the form bar (close, save), the
 * target big and centred, then one group of rows. Save reviews first: the ✓
 * freezes the details, and the ✓ on the review creates the goal.
 */
export function GoalCreateScreen(props: GoalCreateScreenProps) {
  const formatMoney = useFormatMoney()
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [name, setName] = useState(props.unknownPayload?.name ?? '')
  const previous = props.unknownPayload
  const previousDebt = previous?.type === 'debt_paydown' ? previous : null
  const [type, setType] = useState<'save_up' | 'debt_paydown'>(previous?.type ?? 'save_up')
  const debt = type === 'debt_paydown'
  const [priority, setPriority] = useState(previous?.priority ?? 0)
  const [target, setTarget] = useState(previous && previous.type !== 'debt_paydown' ? formatNumberInput(previous.targetAmount, locale) : '')
  const [balance, setBalance] = useState(previousDebt ? formatNumberInput(previousDebt.currentBalance, locale) : '')
  const [rate, setRate] = useState(previousDebt ? formatNumberInput(previousDebt.annualInterestRatePercent, locale) : '')
  const [minimum, setMinimum] = useState(previousDebt ? formatNumberInput(previousDebt.minimumPayment, locale) : '')
  const [extra, setExtra] = useState(previousDebt?.extraPayment ? formatNumberInput(previousDebt.extraPayment, locale) : '')
  const [description, setDescription] = useState(props.unknownPayload?.description ?? '')
  const [monthly, setMonthly] = useState(previous?.type !== 'debt_paydown' && previous?.monthlyContributionTarget ? formatNumberInput(previous.monthlyContributionTarget, locale) : '')
  const [targetDate, setTargetDate] = useState(props.unknownPayload?.targetDate?.slice(0, 10) ?? '')
  const [reviewed, setReviewed] = useState<Readonly<GoalCreateWrite> | null>(props.unknownPayload)
  // Back at the form, the message answers a goal that is being changed: reviewing that one starts at its top.
  const [edited, setEdited] = useState(false)
  const unknown = props.unknownPayload !== null
  // What the form holds then may have been there when it opened, and is still not known to be saved.
  const [another, setAnother] = useState(false)
  const changed = useChangedSinceOpening([name, type, priority, target, balance, rate, minimum, extra, description, monthly, targetDate])
  // With another one typed, there is something to lose beside the goal that got no answer.
  useReportDirty((changed || another) && (!unknown || JSON.stringify(reviewed) !== JSON.stringify(props.unknownPayload)) && props.confirmedGoalId === null, props.onDirtyChange)
  // The currency can arrive after the review was opened: an amount it has no decimals for goes back to the form.
  const fits = reviewed === null || props.currencyCode === undefined || goalCreateFitsCurrency(reviewed, props.currencyCode)
  const effectiveReviewed = props.unknownPayload ?? (fits ? reviewed : null)

  useEffect(() => {
    if (!props.pending) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => subscription.remove()
  }, [props.pending])

  const currency = props.currencyCode
  const parsed = goalCreateWriteSchema.safeParse({
    name,
    ...(description.length ? { description } : {}),
    ...(priority ? { priority } : {}),
    ...(targetDate.trim() ? { targetDate: parseGoalTargetDate(targetDate) } : {}),
    ...(debt ? {
      type,
      currentBalance: parseLocalizedGoalMoney(balance, locale, currency),
      annualInterestRatePercent: parseDebtInput('annualInterestRatePercent', rate, locale),
      minimumPayment: parseLocalizedGoalMoney(minimum, locale, currency),
      ...(extra.trim() ? { extraPayment: parseDebtInput('extraPayment', extra, locale, currency) } : {}),
    } : {
      targetAmount: parseLocalizedGoalMoney(target, locale, currency),
      ...(monthly.trim() ? { monthlyContributionTarget: parseLocalizedGoalMoney(monthly, locale, currency) } : {}),
    }),
  })
  const invalid = (field: string) => parsed.error?.issues.some(issue => issue.path[0] === field)
  const ready = parsed.success
  const nameError = invalid('name') && name.length > 0 ? t('goalCreate.fieldErrors.name') : null
  const smallestUnit = currency === undefined ? null : formatMoneyForDisplay(smallestAmount(currency), { locale, currency }, false)
  const targetError = smallestUnit && invalid(debt ? 'currentBalance' : 'targetAmount') && (debt ? balance : target).trim() ? t('goalCreate.fieldErrors.target', { amount: smallestUnit }) : null
  const monthlyError = smallestUnit && invalid(debt ? 'minimumPayment' : 'monthlyContributionTarget') && (!debt || minimum.trim()) ? t('goalCreate.fieldErrors.monthly', { amount: smallestUnit }) : null
  const dateError = invalid('targetDate') ? t('goalCreate.fieldErrors.date') : undefined

  const stageReview = () => {
    if (parsed.success) setReviewed(Object.freeze(parsed.data))
  }

  const amount = (value: number) => formatMoney(value, currency === undefined ? { locale, currency: null, minimumFractionDigits: 0, maximumFractionDigits: 4 } : { locale, currency })
  const date = effectiveReviewed?.targetDate ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(effectiveReviewed.targetDate)) : null
  // The lost goal turned up just before this one was sent. Looking at the details again comes before sending.
  const arrived = props.failure === 'arrived' && !edited
  const confirming = effectiveReviewed !== null && !unknown && !arrived && props.confirmedGoalId === null

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={props.pending}
        closeLabel={t('common.close')}
        onClose={props.onBack}
        onSave={!effectiveReviewed ? stageReview : confirming ? () => { setEdited(false); void props.onSubmit(effectiveReviewed) } : undefined}
        saveDisabled={!effectiveReviewed ? !ready : props.pending}
        next={!effectiveReviewed}
        saveLabel={!effectiveReviewed ? t('goalCreate.review') : props.pending ? t('goalCreate.creating') : t('goalCreate.confirm')}
        saving={confirming && props.pending}
        title={t('goalCreate.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {!effectiveReviewed ? (
            <View style={styles.form}>
              <AmountEntry
                accessibilityLabel={t(debt ? 'goalCreate.currentBalance' : 'goalCreate.target')}
                caption={t(debt ? 'goalCreate.currentBalance' : 'goalCreate.target')}
                currency={currency ?? null}
                error={targetError}
                locale={locale}
                onChangeText={debt ? setBalance : setTarget}
                value={debt ? balance : target}
              />
              <FormGroup>
                <FormSelectRow key="type" testID="goal-create-type" placeholder={t('goalCreate.notSet')} label={t('goalCreate.type')} value={type} onChange={setType} options={(['save_up', 'debt_paydown'] as const).map(value => ({ value, label: t(value === 'debt_paydown' ? 'goals.typeDebt' : 'goals.typeSaveUp') }))} />
                <FormTextRow key="name" autoCapitalize="sentences" error={nameError} label={t('goalCreate.name')} maxLength={100} onChangeText={setName} value={name} />
                <GoalPriorityField key="priority" value={priority} onChange={setPriority} />
                {debt ? <FormTextRow key="rate" label={t('goalCreate.annualInterestRatePercent')} keyboardType="decimal-pad" error={invalid('annualInterestRatePercent') && rate.trim() ? t('goalCreate.rateError') : null} onChangeText={setRate} value={rate} /> : null}
                {debt ? <FormTextRow key="minimum" label={t('goalCreate.minimumPayment')} keyboardType="decimal-pad" error={monthlyError} onChangeText={setMinimum} value={minimum} /> : <FormTextRow key="monthly" error={monthlyError} keyboardType="decimal-pad" label={t('goalCreate.monthly')} onChangeText={setMonthly} placeholder={t('goalCreate.optional')} value={monthly} />}
                {debt ? <FormTextRow key="extra" label={t('goalCreate.extraPayment')} keyboardType="decimal-pad" placeholder={t('goalCreate.optional')} error={smallestUnit && invalid('extraPayment') ? t('goalCreate.extraError', { amount: smallestUnit }) : null} onChangeText={setExtra} value={extra} /> : null}
                <DateField key="date" appearance="row" error={dateError} label={t('goalCreate.date')} minimumDate={tomorrow()} onChange={(value) => setTargetDate(value ?? '')} optional value={targetDate || null} />
                <FormTextRow key="description" label={t('goalCreate.description')} maxLength={500} multiline onChangeText={setDescription} placeholder={t('goalCreate.optional')} value={description} />
              </FormGroup>
              <Text tone="muted" variant="meta">{t('goalCreate.currencyHelper')}</Text>
            </View>
          ) : (
            <View style={styles.form}>
              <View style={styles.reviewHead}>
                <Text accessibilityRole="header" variant="heading">{t('goalCreate.reviewTitle')}</Text>
                <Text tone="muted" variant="meta">{t('goalCreate.reviewHelper')}</Text>
              </View>
              <View style={[styles.reviewList, { borderColor: palette.border }]}>
                <ReviewRow first label={t('goalCreate.name')} value={effectiveReviewed.name} />
                <ReviewRow label={t('goalCreate.type')} value={t(effectiveReviewed.type === 'debt_paydown' ? 'goals.typeDebt' : 'goals.typeSaveUp')} />
                <ReviewRow label={t('goalCreate.priority')} value={t(priorityLabel(effectiveReviewed.priority ?? 0))} />
                {effectiveReviewed.type === 'debt_paydown' ? (
                  <>
                    <ReviewRow data label={t('goalCreate.currentBalance')} value={amount(effectiveReviewed.currentBalance)} />
                    <ReviewRow data label={t('goalCreate.annualInterestRatePercent')} value={formatNumberInput(effectiveReviewed.annualInterestRatePercent, locale)} />
                    <ReviewRow data label={t('goalCreate.minimumPayment')} value={amount(effectiveReviewed.minimumPayment)} />
                    <ReviewRow data label={t('goalCreate.extraPayment')} value={amount(effectiveReviewed.extraPayment ?? 0)} />
                  </>
                ) : <ReviewRow data label={t('goalCreate.target')} value={amount(effectiveReviewed.targetAmount)} />}
                <ReviewRow label={t('goalCreate.description')} value={effectiveReviewed.description || t('goalCreate.notSet')} />
                {effectiveReviewed.type !== 'debt_paydown' ? <ReviewRow data={Boolean(effectiveReviewed.monthlyContributionTarget)} label={t('goalCreate.monthly')} value={effectiveReviewed.monthlyContributionTarget ? amount(effectiveReviewed.monthlyContributionTarget) : t('goalCreate.notSet')} /> : null}
                <ReviewRow label={t('goalCreate.date')} value={date ?? t('goalCreate.notSet')} />
                <ReviewRow label={t('goalCreate.currency')} value={currency ?? t('goalCreate.profileCurrency')} />
              </View>
              {props.failure && !unknown ? <Notice scrollIntoView={!edited} message={t(`goalCreate.failures.${props.failure}`)} tone="destructive" /> : null}
              {unknown ? (
                <View style={styles.state}>
                  <Notice scrollIntoView message={t('goalCreate.unknownMessage')} title={t('goalCreate.unknownTitle')} tone="destructive" />
                  <Text tone="muted" variant="meta">{props.refreshingGoals ? t('goalCreate.reconciling') : props.goalsRefreshFailed ? t('goalCreate.refreshFailed') : t('goalCreate.reviewGoals')}</Text>
                  <Text tone="muted" variant="meta">{t('goalCreate.noInference')}</Text>
                  <View style={styles.actions}>
                    <Button label={t('goalCreate.returnGoals')} onPress={props.onBack} variant="secondary" />
                    <Button disabled={props.refreshingGoals} label={props.refreshingGoals ? t('goalCreate.refreshingGoals') : t('goalCreate.refreshGoals')} loading={props.refreshingGoals} onPress={() => void props.onRefreshGoals()} />
                    {props.onCreateAnother ? <Button label={t('goalCreate.createAnother')} onPress={() => { setReviewed(null); setEdited(true); setAnother(true); props.onCreateAnother?.() }} variant="secondary" /> : null}
                  </View>
                </View>
              ) : props.confirmedGoalId !== null ? (
                <View style={styles.state}>
                  {props.detailState === 'unavailable'
                    ? <Notice message={t('goalCreate.detailUnavailableMessage', { id: props.confirmedGoalId })} title={t('goalCreate.detailUnavailableTitle')} />
                    : (
                      <View style={styles.reviewHead}>
                        <Text accessibilityRole="header" variant="bodyStrong">{t('goalCreate.detailLoading')}</Text>
                        <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('goalCreate.detailLoadingMessage', { id: props.confirmedGoalId })}</Text>
                      </View>
                    )}
                  {props.detailState === 'unavailable' ? (
                    <View style={styles.actions}>
                      <Button label={t('goalCreate.returnGoals')} onPress={props.onBack} variant="secondary" />
                      <Button label={t('goalCreate.retryDetails')} onPress={() => void props.onRetryDetails()} />
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.state}>
                  {arrived ? <Text tone="muted" variant="meta">{t('common.mayHaveTwice')}</Text> : null}
                  <View style={styles.actions}>
                    {arrived ? <Button label={t('goalCreate.returnGoals')} onPress={props.onBack} /> : null}
                    <Button disabled={props.pending} label={t('goalCreate.edit')} onPress={() => { setReviewed(null); setEdited(true) }} variant="secondary" />
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function ReviewRow({ label, value, data = false, first = false }: { label: string; value: string; data?: boolean; first?: boolean }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.reviewRow, !first && { borderTopWidth: 1, borderTopColor: palette.border }]}>
      <Text style={styles.reviewLabel} variant="body">{label}</Text>
      <Text style={styles.reviewValue} variant={data ? 'amountBase' : 'body'}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn },
  form: { gap: themeTokens.spacing[4] },
  reviewHead: { gap: themeTokens.spacing[2], paddingTop: themeTokens.spacing[4] },
  reviewList: { borderWidth: 1, borderRadius: themeTokens.radius.xl },
  reviewRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3] },
  reviewLabel: { flexShrink: 0, maxWidth: '50%' },
  reviewValue: { flexShrink: 1, textAlign: 'right' },
  state: { gap: themeTokens.spacing[3] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
