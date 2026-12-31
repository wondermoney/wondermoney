import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, BackHandler, StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { AmountEntry } from '@/components/ui/amount-entry'
import { Button } from '@/components/ui/button'
import { DateField, parseIsoDate } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { formatNumberInput, toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { basisPointsToPercent, percentToBasisPoints } from '@/lib/formatters/interest-rate'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { loanMaturityDate, loanNumberErrors, validPaymentDay } from './loan-form-rows'
import { LoanTerms } from './loan-terms'
import { NO_SECURED_ASSET, type SecuredAssetOption } from './loan-secured-asset'
import { loanWriteSchema, type AmortizationMethod, type LoanRateType, type LoanType, type LoanWrite } from './loans-contract'
import { classifyLoanWriteFailure, type LoanWriteFailure } from './use-loan-metadata-mutation'

const CREDIT_TYPES: readonly LoanType[] = ['MORTGAGE', 'AUTO_LOAN', 'PERSONAL_LOAN', 'STUDENT_LOAN', 'OTHER']

export type LoanEditModel = Readonly<{
  id: number
  name: string
  providerName: string | null
  notes: string | null
  includeInNetWorth: boolean
  type: LoanType
  amortizationMethod?: AmortizationMethod
  originalPrincipal?: number | null
  rateType?: LoanRateType
  maturityDate?: string
  openingPrincipalBalance: number
  openingBalanceDate: string
  regularPaymentAmount: number | null
  paymentDayOfMonth?: number | null
  annualInterestRateBps: number | null
  termMonths: number | null
  /** The loan's currency (ISO code), shown on the principal; it can't be changed here. */
  currencyCode?: string | null
  /** The manual asset the loan is secured against, if any. */
  securedAssetKey?: number | null
}>

export type LoanEditViewState =
  | { status: 'loading' | 'access-transition' }
  | { status: 'error' | 'invalid-response' | 'not-found' | 'invalid-route' }
  | { status: 'loaded' | 'refresh-error'; model: LoanEditModel; refreshing?: boolean }

type Props = Readonly<{
  state: LoanEditViewState
  onBack: () => void
  onRetry: () => void | Promise<void>
  onSaveLoan: (value: LoanWrite) => Promise<void>
  onRefreshAuthoritative: () => Promise<LoanEditModel | null>
  pending: boolean
  refreshRequired: boolean
  /** The assets "Secured against" offers (`securedAssetOptions`); the row hides when there are none. */
  securedAssets?: readonly SecuredAssetOption[]
}>


export function createLoanMetadataChanges(
  original: Pick<LoanEditModel, 'name' | 'providerName' | 'notes' | 'type' | 'openingPrincipalBalance' | 'openingBalanceDate' | 'regularPaymentAmount' | 'paymentDayOfMonth' | 'annualInterestRateBps' | 'termMonths' | 'securedAssetKey' | 'amortizationMethod' | 'rateType' | 'originalPrincipal'>,
  current: { name: string; providerName: string; notes: string; type: LoanType; amortizationMethod?: AmortizationMethod; rateType?: LoanRateType; originalPrincipal?: string; openingPrincipalBalance: string; openingBalanceDate: string; regularPaymentAmount: string; paymentDayOfMonth?: string; annualInterestRateBps: string; termMonths: string; securedAssetKey?: number | null },
): LoanWrite | null {
  const changes: LoanWrite = {}
  if (current.name !== original.name) changes.name = current.name
  if (current.providerName !== (original.providerName ?? '')) changes.providerName = current.providerName
  if (current.notes !== (original.notes ?? '')) changes.notes = current.notes
  if (current.type !== original.type) changes.type = current.type
  if (current.amortizationMethod && current.amortizationMethod !== (original.amortizationMethod ?? 'FRENCH')) changes.amortizationMethod = current.amortizationMethod
  if (current.rateType && current.rateType !== (original.rateType ?? 'UNKNOWN')) changes.rateType = current.rateType
  if (current.originalPrincipal?.trim() && Number(current.originalPrincipal) !== original.originalPrincipal) changes.originalPrincipal = Number(current.originalPrincipal)
  // Optional numeric fields can't be cleared via PATCH (baseLoanSchema keeps them optional, not
  // nullable) — blanking one back to empty is treated as a no-op rather than an unsendable "clear".
  const principal = Number(current.openingPrincipalBalance)
  if (current.openingPrincipalBalance.trim() !== '' && principal !== original.openingPrincipalBalance) {
    changes.openingPrincipalBalance = principal
  }
  if (current.openingBalanceDate.trim() !== '' && current.openingBalanceDate !== original.openingBalanceDate) {
    changes.openingBalanceDate = current.openingBalanceDate
  }
  const installment = Number(current.regularPaymentAmount)
  if (current.regularPaymentAmount.trim() !== '' && installment !== original.regularPaymentAmount) {
    changes.regularPaymentAmount = installment
  }
  // The stored value is basis points; the field shows a percentage, so the
  // comparison has to happen in the same unit or every save looks like a change.
  const rate = percentToBasisPoints(Number(current.annualInterestRateBps))
  if (current.annualInterestRateBps.trim() !== '' && rate !== original.annualInterestRateBps) {
    changes.annualInterestRateBps = rate
  }
  const term = Number(current.termMonths)
  if (current.termMonths.trim() !== '' && term !== original.termMonths) {
    changes.termMonths = term
  }
  const day = current.paymentDayOfMonth?.trim()
  if (day && Number(day) !== original.paymentDayOfMonth) changes.paymentDayOfMonth = Number(day)
  if (changes.termMonths !== undefined || changes.openingBalanceDate !== undefined) {
    const maturity = loanMaturityDate(current.openingBalanceDate, changes.termMonths ?? original.termMonths)
    if (maturity) changes.maturityDate = maturity
  }
  // Unlike the numbers, the link can be cleared: PATCH takes null to unlink.
  if (current.securedAssetKey !== undefined && current.securedAssetKey !== (original.securedAssetKey ?? null)) {
    changes.securedAssetKey = current.securedAssetKey
  }
  return Object.keys(changes).length > 0 ? changes : null
}

const confirmDiscard = (title: string, message: string, cancel: string, proceed: string) => new Promise<boolean>((resolve) => {
  Alert.alert(title, message, [
    { text: cancel, style: 'cancel', onPress: () => resolve(false) },
    { text: proceed, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) })
})

export function LoanEditScreen(props: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (props.state.status === 'access-transition') return null
  if (props.state.status === 'loading') {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar closeLabel={t('common.close')} onClose={props.onBack} title={t('loanEdit.title')} />
        <View accessibilityLabel={t('loanEdit.loading')} accessibilityRole="progressbar" style={styles.center}><Text tone="muted" variant="meta">{t('loanEdit.loading')}</Text></View>
      </SafeAreaView>
    )
  }
  if (props.state.status !== 'loaded' && props.state.status !== 'refresh-error') return <EditFailure status={props.state.status} onBack={props.onBack} onRetry={props.onRetry} />
  return <LoanEditForm key={props.state.model.id} {...props} model={props.state.model} stale={props.state.status === 'refresh-error'} />
}

/**
 * Edit loan, as a calm-structure flow: the form bar (close, save details),
 * the opening principal big and centred, the details as one group of rows,
 * then the net worth switch on its own, which saves through its own
 * confirmation rather than the ✓.
 */
function LoanEditForm({ model, stale, onBack, onSaveLoan, onRefreshAuthoritative, pending, refreshRequired, securedAssets = [] }: Omit<Props, 'state' | 'onRetry'> & { model: LoanEditModel; stale: boolean }) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  // Read in the app's language ("1.234,56" in pt and es), then compared and sent as dot decimals.
  const decimal = (value: string) => toWireDecimalInput(value, locale)
  const [saved, setSaved] = useState<LoanEditModel>(model)
  const [name, setName] = useState(model.name)
  const [providerName, setProviderName] = useState(model.providerName ?? '')
  const [notes, setNotes] = useState(model.notes ?? '')
  const [type, setType] = useState<LoanType>(model.type)
  const [openingPrincipalBalance, setOpeningPrincipalBalance] = useState(() => formatNumberInput(model.openingPrincipalBalance, locale))
  const [openingBalanceDate, setOpeningBalanceDate] = useState(model.openingBalanceDate)
  const formatOptional = (value: number | null) => value === null ? '' : formatNumberInput(value, locale)
  const formatRate = (bps: number | null) => formatOptional(bps === null ? null : basisPointsToPercent(bps))
  const [amortizationMethod, setMethod] = useState<AmortizationMethod>(model.amortizationMethod ?? 'FRENCH')
  const [rateType, setRateType] = useState<LoanRateType>(model.rateType ?? 'UNKNOWN')
  const [originalPrincipal, setOriginal] = useState(() => formatOptional(model.originalPrincipal ?? null))
  const [paymentDayOfMonth, setPaymentDay] = useState(String(model.paymentDayOfMonth ?? ''))
  const [regularPaymentAmount, setRegularPaymentAmount] = useState(() => formatOptional(model.regularPaymentAmount))
  const [annualInterestRateBps, setAnnualInterestRateBps] = useState(() => formatRate(model.annualInterestRateBps))
  const [termMonths, setTermMonths] = useState(model.termMonths === null ? '' : String(model.termMonths))
  const [securedAssetKey, setSecuredAssetKey] = useState<number | null>(model.securedAssetKey ?? null)
  const [includeInNetWorth, setIncludeInNetWorth] = useState(model.includeInNetWorth)
  const [confirmationTarget, setConfirmationTarget] = useState<boolean | null>(null)
  const [refreshingAuthoritative, setRefreshingAuthoritative] = useState(false)
  const [failure, setFailure] = useState<LoanWriteFailure | null>(null)
  const typed = { originalPrincipal: decimal(originalPrincipal), openingPrincipalBalance: decimal(openingPrincipalBalance), regularPaymentAmount: decimal(regularPaymentAmount), annualInterestRateBps: decimal(annualInterestRateBps), termMonths }
  const changes = createLoanMetadataChanges(saved, { name, providerName, notes, type, rateType, amortizationMethod, openingBalanceDate, paymentDayOfMonth, securedAssetKey, ...typed })
  const inclusionDirty = includeInNetWorth !== saved.includeInNetWorth
  // Opening principal is required. A blank field is omitted from a sparse
  // patch, which would otherwise let another edit silently keep the old value.
  const missingPrincipal = openingPrincipalBalance.trim() === ''
  const hasPaymentDay = saved.paymentDayOfMonth != null
  const invalidPaymentDay = (hasPaymentDay || paymentDayOfMonth.trim() !== '') && !validPaymentDay(paymentDayOfMonth)
  const invalidOriginal = typed.originalPrincipal === '' ? saved.originalPrincipal != null
    : !Number.isFinite(Number(typed.originalPrincipal)) || Number(typed.originalPrincipal) <= 0 || Number(typed.originalPrincipal) < Number(typed.openingPrincipalBalance)
  const maturity = changes?.openingBalanceDate || changes?.termMonths != null
    ? changes.maturityDate
    : saved.maturityDate ?? loanMaturityDate(openingBalanceDate, saved.termMonths)
  const dirty = invalidOriginal || changes !== null || inclusionDirty || missingPrincipal || invalidPaymentDay
  const locked = pending || refreshingAuthoritative
  const inclusionLocked = locked || refreshRequired || stale
  const fieldsLocked = locked || refreshRequired
  const numbers = loanNumberErrors(typed)
  const nameError = name === '' ? t('loanCreate.fieldErrors.name') : null
  const dateError = parseIsoDate(openingBalanceDate) ? undefined : t('loanCreate.fieldErrors.startDate')
  const valid = !invalidOriginal && changes !== null && !missingPrincipal && !invalidPaymentDay && !dateError && loanWriteSchema.safeParse(changes).success && !numbers.principal && !numbers.installment && !numbers.rate && !numbers.term

  const requestExit = async () => {
    if (locked) return
    if (!dirty || await confirmDiscard(t('loanEdit.discardTitle'), t('loanEdit.discardMessage'), t('common.cancel'), t('loanEdit.discard'))) onBack()
  }
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void requestExit()
      return true
    })
    return () => subscription.remove()
  })

  const saveMetadata = async () => {
    if (!changes || !valid || locked || refreshRequired) return
    if (!loanWriteSchema.safeParse(changes).success) { setFailure('invalid'); return }
    setFailure(null)
    try {
      await onSaveLoan(changes)
      setSaved((current) => ({ ...current, ...changes }))
    } catch (error) {
      setFailure(classifyLoanWriteFailure(error))
    }
  }

  const stageInclusion = (target: boolean) => {
    if (inclusionLocked || confirmationTarget !== null || target === saved.includeInNetWorth) return
    setFailure(null)
    setIncludeInNetWorth(target)
    setConfirmationTarget(target)
  }

  const cancelInclusion = () => {
    if (locked) return
    setIncludeInNetWorth(saved.includeInNetWorth)
    setConfirmationTarget(null)
  }

  const saveInclusion = async () => {
    if (confirmationTarget === null || inclusionLocked) return
    const frozenTarget = confirmationTarget
    const value: LoanWrite = { includeInNetWorth: frozenTarget }
    if (!loanWriteSchema.safeParse(value).success) { setFailure('invalid'); return }
    setFailure(null)
    try {
      await onSaveLoan(value)
      setSaved((current) => ({ ...current, includeInNetWorth: frozenTarget }))
      setIncludeInNetWorth(frozenTarget)
      setConfirmationTarget(null)
    } catch (error) {
      setFailure(classifyLoanWriteFailure(error))
    }
  }

  const refreshAuthoritative = async () => {
    if (locked) return
    const preserveInclusionIntent = confirmationTarget !== null || inclusionDirty
    setRefreshingAuthoritative(true)
    try {
      const authoritative = await onRefreshAuthoritative()
      if (!authoritative) return
      // Rebase the draft on fresh data while keeping only the values the user edited.
      if (changes?.name === undefined) setName(authoritative.name)
      if (changes?.providerName === undefined) setProviderName(authoritative.providerName ?? '')
      if (changes?.notes === undefined) setNotes(authoritative.notes ?? '')
      if (changes?.type === undefined) setType(authoritative.type)
      if (!invalidOriginal && changes?.originalPrincipal === undefined) setOriginal(formatOptional(authoritative.originalPrincipal ?? null))
      if (changes?.amortizationMethod === undefined) setMethod(authoritative.amortizationMethod ?? 'FRENCH')
      if (changes?.rateType === undefined) setRateType(authoritative.rateType ?? 'UNKNOWN')
      if (changes?.openingPrincipalBalance === undefined) setOpeningPrincipalBalance(formatNumberInput(authoritative.openingPrincipalBalance, locale))
      if (changes?.openingBalanceDate === undefined) setOpeningBalanceDate(authoritative.openingBalanceDate)
      if (changes?.regularPaymentAmount === undefined) setRegularPaymentAmount(formatOptional(authoritative.regularPaymentAmount))
      if (changes?.annualInterestRateBps === undefined) setAnnualInterestRateBps(formatRate(authoritative.annualInterestRateBps))
      if (changes?.paymentDayOfMonth === undefined && !invalidPaymentDay) setPaymentDay(String(authoritative.paymentDayOfMonth ?? ''))
      if (changes?.termMonths === undefined) setTermMonths(authoritative.termMonths === null ? '' : String(authoritative.termMonths))
      if (changes?.securedAssetKey === undefined) setSecuredAssetKey(authoritative.securedAssetKey ?? null)
      setSaved(authoritative)
      setFailure(null)
      if (!preserveInclusionIntent) {
        setIncludeInNetWorth(authoritative.includeInNetWorth)
        setConfirmationTarget(null)
      } else if (includeInNetWorth === authoritative.includeInNetWorth) {
        setConfirmationTarget(null)
      }
    } finally {
      setRefreshingAuthoritative(false)
    }
  }

  const refreshAction = <Button disabled={locked} label={refreshingAuthoritative ? t('loanEdit.refreshing') : t('loanEdit.refreshAuthoritative')} loading={refreshingAuthoritative} onPress={() => void refreshAuthoritative()} size="sm" variant="secondary" />

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={locked}
        closeLabel={t('common.close')}
        onClose={() => void requestExit()}
        onSave={() => void saveMetadata()}
        saveDisabled={!valid || locked || refreshRequired}
        saveLabel={pending && confirmationTarget === null ? t('loanEdit.saving') : t('loanEdit.saveDetails')}
        saving={pending && confirmationTarget === null}
        title={t('loanEdit.title')}
      />
      <FormScrollView keyboardDismissMode="interactive" contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {stale && !refreshRequired ? <Notice action={refreshAction} message={t('loanEdit.stale')} /> : null}
          {failure ? <Notice message={t(`loanEdit.failures.${failure}`)} tone="destructive" /> : null}
          {refreshRequired ? <Notice action={refreshAction} message={t('loanEdit.refreshRequired')} tone="destructive" /> : null}
          <AmountEntry
            accessibilityLabel={t('loanEdit.principal')}
            caption={t('loanEdit.principal')}
            currency={model.currencyCode ?? null}
            editable={!fieldsLocked}
            error={missingPrincipal || numbers.principal ? t('loanCreate.fieldErrors.principal') : null}
            locale={locale}
            onChangeText={setOpeningPrincipalBalance}
            value={openingPrincipalBalance}
          />
          <View style={styles.section}>
            <Text accessibilityRole="header" variant="heading">{t('loanEdit.detailsTitle')}</Text>
            <FormGroup>
              <FormTextRow key="name" accessibilityHint={t('loanEdit.nameHint')} editable={!fieldsLocked} error={nameError} label={t('loanEdit.name')} maxLength={255} onChangeText={setName} returnKeyType="next" value={name} />
              <FormTextRow key="provider" accessibilityHint={t('loanEdit.providerHint')} editable={!fieldsLocked} label={t('loanEdit.provider')} maxLength={255} onChangeText={setProviderName} placeholder={t('loanCreate.optional')} returnKeyType="next" value={providerName} />
              <FormSelectRow key="type" disabled={fieldsLocked} label={t('loanEdit.type')} onChange={setType} options={CREDIT_TYPES.map((item) => ({ value: item, label: t(`loans.type.${item}`) }))} placeholder={t('loanCreate.choose')} value={type} />
              {securedAssets.length > 0 || securedAssetKey !== null ? (
                <FormSelectRow
                  key="secured-asset"
                  disabled={fieldsLocked}
                  hint={t('loanForm.securedAssetHint')}
                  label={t('loanForm.securedAsset')}
                  onChange={(value) => setSecuredAssetKey(value === NO_SECURED_ASSET ? null : value)}
                  options={[{ value: NO_SECURED_ASSET, label: t('loanForm.securedAssetNone') }, ...securedAssets.map((asset) => ({ value: asset.key, label: asset.name }))]}
                  placeholder={t('loanForm.securedAssetNone')}
                  value={securedAssetKey ?? NO_SECURED_ASSET}
                />
              ) : null}
              <DateField key="date" appearance="row" disabled={fieldsLocked} error={dateError} label={t('loanEdit.startDate')} onChange={(value) => setOpeningBalanceDate(value ?? '')} value={openingBalanceDate || null} />
              <FormTextRow key="installment" accessibilityLabel={t('loanEdit.installmentOptional')} editable={!fieldsLocked} error={numbers.installment ? t('loanCreate.fieldErrors.installment') : null} keyboardType="decimal-pad" label={t('loanCreate.installment')} onChangeText={setRegularPaymentAmount} placeholder={t('loanCreate.optional')} value={regularPaymentAmount} />
              <FormTextRow
                key="payment-day"
                accessibilityLabel={hasPaymentDay ? t('loanForm.paymentDay') : t('loanForm.paymentDayOptional')}
                editable={!fieldsLocked}
                error={invalidPaymentDay ? t('loanForm.invalidPaymentDay') : null}
                keyboardType="number-pad"
                label={t('loanForm.paymentDay')}
                onChangeText={setPaymentDay}
                placeholder={hasPaymentDay ? undefined : t('loanForm.paymentDayPlaceholder')}
                value={paymentDayOfMonth}
              />
              <FormTextRow key="rate" accessibilityLabel={t('loanEdit.interestRateOptional')} editable={!fieldsLocked} error={numbers.rate ? t('loanCreate.fieldErrors.interestRate') : null} keyboardType="decimal-pad" label={t('loanCreate.interestRate')} onChangeText={setAnnualInterestRateBps} placeholder={t('loanCreate.optional')} value={annualInterestRateBps} />
              <FormTextRow key="term" accessibilityLabel={t('loanEdit.termMonthsOptional')} editable={!fieldsLocked} error={numbers.term ? t('loanCreate.fieldErrors.termMonths') : null} keyboardType="number-pad" label={t('loanCreate.termMonths')} onChangeText={setTermMonths} placeholder={t('loanCreate.optional')} value={termMonths} />
              <FormTextRow key="notes" accessibilityHint={t('loanEdit.notesHint')} editable={!fieldsLocked} label={t('loanEdit.notes')} maxLength={10_000} multiline onChangeText={setNotes} placeholder={t('loanCreate.optional')} value={notes} />
            </FormGroup>
            <LoanTerms
              disabled={fieldsLocked}
              method={amortizationMethod} onMethod={setMethod}
              original={originalPrincipal} onOriginal={setOriginal} invalidOriginal={invalidOriginal}
              rateType={rateType} onRateType={setRateType}
              maturity={maturity}
            />
          </View>
          <View style={styles.section}>
            <Text accessibilityRole="header" variant="heading">{t('loanEdit.netWorthTitle')}</Text>
            <FormGroup>
              <FormSwitchRow
                accessibilityHint={t('loanEdit.netWorthHint')}
                accessibilityLabel={t('loanEdit.netWorthSwitch')}
                disabled={inclusionLocked || confirmationTarget !== null}
                hint={t('loanEdit.netWorthHelper')}
                label={t('loanCreate.includeInNetWorth')}
                onValueChange={stageInclusion}
                value={includeInNetWorth}
              />
            </FormGroup>
            {confirmationTarget !== null ? (
              <Notice
                action={(
                  <View style={styles.actions}>
                    <Button disabled={locked} label={t('common.cancel')} onPress={cancelInclusion} size="sm" variant="secondary" />
                    <Button disabled={inclusionLocked} label={pending ? t('loanEdit.saving') : t('loanEdit.netWorthConfirm')} loading={pending} onPress={() => void saveInclusion()} size="sm" />
                  </View>
                )}
                message={t(confirmationTarget ? 'loanEdit.netWorthConfirmInclude' : 'loanEdit.netWorthConfirmExclude')}
                title={t('loanEdit.netWorthConfirmTitle')}
              />
            ) : null}
          </View>
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function EditFailure({ status, onBack, onRetry }: { status: Exclude<LoanEditViewState['status'], 'loaded' | 'refresh-error' | 'loading' | 'access-transition'>; onBack: () => void; onRetry: () => void | Promise<void> }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const canRetry = status !== 'invalid-route'
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('common.close')} onClose={onBack} title={t('loanEdit.title')} />
      <View style={styles.center}>
        <Text accessibilityRole="header" variant="heading">{t(`loanEdit.states.${status}Title`)}</Text>
        <Text tone="muted" variant="meta">{t(`loanEdit.states.${status}Message`)}</Text>
        {canRetry ? <Button label={t('common.retry')} onPress={() => void onRetry()} /> : null}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  section: { gap: themeTokens.spacing[4], paddingTop: themeTokens.spacing[4] },
  center: { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center', alignItems: 'flex-start', padding: themeTokens.layout.screenPadding, gap: themeTokens.spacing[4] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
