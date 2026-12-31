import { useTranslation } from 'react-i18next'

import { FormGroup, FormRowNote, FormSelectRow, FormTextRow } from '@/components/ui/form-row'

import type { AmortizationMethod, LoanRateType } from './loans-contract'
import { formatDate } from './loans-screen'

type Props = {
  disabled: boolean
  original: string
  invalidOriginal: boolean
  onOriginal: (value: string) => void
  method: AmortizationMethod
  onMethod: (method: AmortizationMethod) => void
  rateType: LoanRateType
  onRateType: (type: LoanRateType) => void
  maturity?: string
}

export function LoanTerms({ disabled, original, invalidOriginal, onOriginal, method, onMethod, rateType, onRateType, maturity }: Props) {
  const { t, i18n } = useTranslation()
  return (
    <FormGroup>
      <FormTextRow
        editable={!disabled}
        error={invalidOriginal ? t('loanForm.originalPrincipalTooLow') : null}
        keyboardType="decimal-pad"
        label={t('loanForm.originalPrincipal')}
        onChangeText={onOriginal}
        placeholder={t('loanCreate.optional')}
        value={original}
      />
      <FormSelectRow<AmortizationMethod>
        disabled={disabled}
        label={t('loanForm.amortizationMethod')}
        onChange={onMethod}
        options={[
          { value: 'FRENCH', label: t('loanForm.methods.french') },
          { value: 'CONSTANT_PRINCIPAL', label: t('loanForm.methods.constantPrincipal') },
        ]}
        placeholder={t('loanCreate.choose')}
        value={method}
      />
      <FormSelectRow<LoanRateType>
        disabled={disabled}
        label={t('loanForm.rateType')}
        onChange={onRateType}
        options={(['FIXED', 'VARIABLE', 'UNKNOWN'] as const).map((value) => ({ value, label: t(`loanForm.rateTypes.${value}`) }))}
        placeholder={t('loanCreate.choose')}
        value={rateType}
      />
      {maturity ? <FormRowNote>{`${t('loanDetail.maturity')} ${formatDate(maturity, i18n.resolvedLanguage ?? i18n.language)}`}</FormRowNote> : null}
    </FormGroup>
  )
}
