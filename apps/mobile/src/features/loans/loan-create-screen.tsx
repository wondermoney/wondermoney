import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { AmountEntry } from '@/components/ui/amount-entry'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { currencyOptions } from '@/lib/formatters/currency-name'
import { toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { maybeSaved, type SaveCheck } from '@/lib/api/use-save-check'
import { useChangedSinceOpening, useChangedSinceSent, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { buildLoanCreatePayload, type LoanCreateDraft } from './loan-create-model'
import { loanMaturityDate, loanNumberErrors } from './loan-form-rows'
import { LoanTerms } from './loan-terms'
import { NO_SECURED_ASSET, type SecuredAssetOption } from './loan-secured-asset'
import type { AmortizationMethod, LoanCreateWrite, LoanRateType, LoanType } from './loans-contract'
import type { LoanCreateFailure } from './use-create-loan'

const CREDIT_TYPES: readonly LoanType[] = ['MORTGAGE', 'AUTO_LOAN', 'PERSONAL_LOAN', 'STUDENT_LOAN', 'OTHER']


export type LoanCurrencyOption = Readonly<{ currencyKey: number; code: string; description: string }>

export type LoanCreateScreenProps = Readonly<{
  defaultCurrency?: string | null
  currencies: readonly LoanCurrencyOption[]
  loading: boolean
  metadataError: boolean
  pending: boolean
  saveCheck?: SaveCheck
  outcome: LoanCreateFailure | null
  /** Something differs from what the form opened with. A loan that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetryMetadata?: () => Promise<void>
  onCreate: (value: LoanCreateWrite) => Promise<void>
  /** The assets "Secured against" offers (`securedAssetOptions`); the row hides when there are none. */
  securedAssets?: readonly SecuredAssetOption[]
}>

const localToday = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * Add loan, as a calm-structure flow: the form bar (close, save), the opening
 * principal big and centred, then one group of rows. The ✓ stays disabled
 * until the required fields are valid; an error shows under a row only for
 * what was entered and is wrong.
 */
export function LoanCreateScreen({ defaultCurrency, currencies, loading, metadataError, pending, saveCheck, outcome, onDirtyChange, onBack, onRetryMetadata, onCreate, securedAssets = [] }: LoanCreateScreenProps) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [name, setName] = useState('')
  const [type, setType] = useState<LoanType>('PERSONAL_LOAN')
  const [amortizationMethod, setMethod] = useState<AmortizationMethod>('FRENCH')
  const [rateType, setRateType] = useState<LoanRateType>('FIXED')
  const [originalPrincipal, setOriginal] = useState('')
  const [selectedCurrencyId, setCurrencyId] = useState<number | null>(null)
  const defaultCurrencyId = currencies.find((item) => item.code === defaultCurrency)?.currencyKey ?? null
  const currencyId = selectedCurrencyId ?? defaultCurrencyId
  const [openingPrincipalBalance, setOpeningPrincipalBalance] = useState('')
  const [openingBalanceDate, setOpeningBalanceDate] = useState(localToday)
  const [providerName, setProviderName] = useState('')
  const [paymentDayOfMonth, setPaymentDay] = useState('')
  const [regularPaymentAmount, setRegularPaymentAmount] = useState('')
  const [annualInterestRateBps, setAnnualInterestRateBps] = useState('')
  const [termMonths, setTermMonths] = useState('')
  const [includeInNetWorth, setIncludeInNetWorth] = useState(true)
  const [notes, setNotes] = useState('')
  const [securedAssetKey, setSecuredAssetKey] = useState<number | null>(null)
  const locked = pending
  const typed = useChangedSinceOpening([name, type, amortizationMethod, rateType, originalPrincipal, openingPrincipalBalance, openingBalanceDate, providerName, paymentDayOfMonth, regularPaymentAmount, annualInterestRateBps, termMonths, includeInNetWorth, notes, securedAssetKey])
  // The currency can fill itself in after the form opens.
  const changed = typed || currencyId !== defaultCurrencyId
  const unsent = useChangedSinceSent([name, type, amortizationMethod, rateType, originalPrincipal, openingPrincipalBalance, openingBalanceDate, providerName, paymentDayOfMonth, regularPaymentAmount, annualInterestRateBps, termMonths, includeInNetWorth, notes, securedAssetKey, currencyId], maybeSaved(saveCheck))
  useReportDirty(changed && unsent, onDirtyChange)

  if (loading) return <StatePage palette={palette} title={t('loanCreate.loading')} onBack={onBack} progress />
  if (metadataError) return <StatePage palette={palette} title={t('loanCreate.metadataError')} onBack={onBack} onRetry={onRetryMetadata} />

  // Read in the app's language ("1.234,56" in pt and es), then handed on as dot decimals.
  const decimal = (value: string) => toWireDecimalInput(value, locale)
  const draft: LoanCreateDraft = {
    name,
    type,
    currencyId,
    originalPrincipal: decimal(originalPrincipal),
    rateType,
    amortizationMethod,
    openingPrincipalBalance: decimal(openingPrincipalBalance),
    openingBalanceDate,
    providerName,
    regularPaymentAmount: decimal(regularPaymentAmount),
    paymentDayOfMonth,
    annualInterestRateBps: decimal(annualInterestRateBps),
    termMonths,
    includeInNetWorth,
    notes,
    securedAssetKey,
  }
  const maturity = loanMaturityDate(openingBalanceDate, Number(termMonths))
  const result = buildLoanCreatePayload(draft)
  const invalid = result.success ? new Set<string>() : result.invalidFields
  const numbers = loanNumberErrors(draft as Required<LoanCreateDraft>)
  const nameError = name.length > 0 && invalid.has('name') ? t('loanCreate.fieldErrors.name') : null
  const principalError = numbers.principal ? t('loanCreate.fieldErrors.principal') : null
  const dateError = openingBalanceDate.trim() !== '' && invalid.has('openingBalanceDate') ? t('loanCreate.fieldErrors.startDate') : undefined
  const currency = currencies.find((item) => item.currencyKey === currencyId) ?? null

  const submit = () => {
    if (!result.success || locked) return
    void onCreate(result.payload)
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={locked}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={submit}
        saveDisabled={!result.success || locked}
        saveLabel={pending ? t('loanCreate.saving') : t('loanCreate.save')}
        saving={pending}
        saveCheck={saveCheck}
        title={t('loanCreate.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <AmountEntry
            accessibilityLabel={t('loanCreate.principal')}
            caption={t('loanCreate.principal')}
            currency={currency?.code ?? null}
            editable={!locked}
            error={principalError}
            locale={locale}
            onChangeText={setOpeningPrincipalBalance}
            value={openingPrincipalBalance}
          />
          <FormGroup>
            <FormTextRow key="name" editable={!locked} error={nameError} label={t('loanCreate.name')} maxLength={255} onChangeText={setName} placeholder={t('loanCreate.namePlaceholder')} value={name} />
            <FormSelectRow key="type" disabled={locked} label={t('loanCreate.type')} onChange={setType} options={CREDIT_TYPES.map((item) => ({ value: item, label: t(`loans.type.${item}`) }))} placeholder={t('loanCreate.choose')} value={type} />
            <FormSelectRow key="currency" disabled={locked} label={t('loanCreate.currency')} onChange={setCurrencyId} options={currencyOptions(currencies, locale)} placeholder={t('loanCreate.choose')} searchable value={currencyId} />
            <DateField key="date" appearance="row" disabled={locked} error={dateError} label={t('loanCreate.startDate')} onChange={(value) => setOpeningBalanceDate(value ?? '')} value={openingBalanceDate || null} />
            <FormTextRow key="provider" accessibilityLabel={t('loanCreate.providerOptional')} editable={!locked} label={t('loanCreate.provider')} maxLength={255} onChangeText={setProviderName} placeholder={t('loanCreate.optional')} value={providerName} />
            <FormTextRow key="installment" accessibilityLabel={t('loanCreate.installmentOptional')} editable={!locked} error={numbers.installment ? t('loanCreate.fieldErrors.installment') : null} keyboardType="decimal-pad" label={t('loanCreate.installment')} onChangeText={setRegularPaymentAmount} placeholder={t('loanCreate.optional')} value={regularPaymentAmount} />
            <FormTextRow
              key="payment-day"
              accessibilityLabel={t('loanForm.paymentDayOptional')}
              editable={!locked}
              error={invalid.has('paymentDayOfMonth') ? t('loanForm.invalidPaymentDay') : null}
              keyboardType="number-pad"
              label={t('loanForm.paymentDay')}
              onChangeText={setPaymentDay}
              placeholder={t('loanForm.paymentDayPlaceholder')}
              value={paymentDayOfMonth}
            />
            <FormTextRow key="rate" accessibilityLabel={t('loanCreate.interestRateOptional')} editable={!locked} error={numbers.rate ? t('loanCreate.fieldErrors.interestRate') : null} keyboardType="decimal-pad" label={t('loanCreate.interestRate')} onChangeText={setAnnualInterestRateBps} placeholder={t('loanCreate.optional')} value={annualInterestRateBps} />
            <FormTextRow key="term" accessibilityLabel={t('loanCreate.termMonthsOptional')} editable={!locked} error={numbers.term ? t('loanCreate.fieldErrors.termMonths') : null} keyboardType="number-pad" label={t('loanCreate.termMonths')} onChangeText={setTermMonths} placeholder={t('loanCreate.optional')} value={termMonths} />
            {securedAssets.length > 0 ? (
              <FormSelectRow
                key="secured-asset"
                disabled={locked}
                hint={t('loanForm.securedAssetHint')}
                label={t('loanForm.securedAsset')}
                onChange={(value) => setSecuredAssetKey(value === NO_SECURED_ASSET ? null : value)}
                options={[{ value: NO_SECURED_ASSET, label: t('loanForm.securedAssetNone') }, ...securedAssets.map((asset) => ({ value: asset.key, label: asset.name }))]}
                placeholder={t('loanForm.securedAssetNone')}
                value={securedAssetKey ?? NO_SECURED_ASSET}
              />
            ) : null}
            <FormSwitchRow key="net-worth" disabled={locked} label={t('loanCreate.includeInNetWorth')} onValueChange={setIncludeInNetWorth} value={includeInNetWorth} />
            <FormTextRow key="notes" accessibilityLabel={t('loanCreate.notesOptional')} editable={!locked} label={t('loanCreate.notes')} maxLength={10_000} multiline onChangeText={setNotes} placeholder={t('loanCreate.notesPlaceholder')} value={notes} />
          </FormGroup>
          <LoanTerms
            disabled={locked}
            method={amortizationMethod} onMethod={setMethod}
            original={originalPrincipal} onOriginal={setOriginal} invalidOriginal={invalid.has('originalPrincipal')}
            rateType={rateType} onRateType={setRateType}
            maturity={maturity}
          />
          {outcome ? <Notice scrollIntoView message={t(`loanCreate.failures.${outcome}`)} tone="destructive" /> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

function StatePage({ palette, title, onBack, onRetry, progress = false }: { palette: ReturnType<typeof usePalette>; title: string; onBack: () => void; onRetry?: () => Promise<void>; progress?: boolean }) {
  const { t } = useTranslation()
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('common.close')} onClose={onBack} title={t('loanCreate.title')} />
      <View style={styles.state}>
        <Text accessibilityRole={progress ? 'progressbar' : 'alert'} tone={progress ? 'muted' : 'default'} variant="meta">{title}</Text>
        {onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="secondary" /> : null}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  state: { flex: 1, alignItems: 'flex-start', gap: themeTokens.spacing[3], padding: themeTokens.layout.screenPadding },
})
