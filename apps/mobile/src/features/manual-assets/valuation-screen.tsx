import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { AmountEntry } from '@/components/ui/amount-entry'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { formatNumberInput, toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { useChangedSinceSent, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { buildValuationPayload } from './asset-forms-model'
import { MAX_MANUAL_ASSET_VALUE, type ManualAssetValuationWrite } from './manual-assets-contract'
import { formatDay, localToday } from './manual-assets-view-model'
import type { ValuationWriteFailure } from './use-manual-asset-writes'

/** What the form opens with. */
export type ValuationStart =
  /** A new valuation: the asset's value today, and the day of the valuation it comes from. */
  | Readonly<{ kind: 'new'; value: number | null; valuedOn: string | null; estimated: boolean }>
  /** The valuation being corrected. */
  | Readonly<{ kind: 'correction'; value: number; date: string; note: string | null }>

/**
 * "Update value": what the asset is worth on a day. It records a valuation, never a transaction;
 * a value already recorded for that day is replaced. As on the web (`ValuationDrawer`) it starts
 * from the current value, and says from which day that is. "Edit valuation" is the same form with
 * the valuation's own value, date and note.
 *
 * The asset can arrive after the form opens: what it starts with fills in then, and never replaces
 * something already typed.
 */
export function ValuationScreen({ assetName, correcting = false, currency, start, pending, outcome, onDirtyChange, onBack, onRetryLoad, onSave }: Readonly<{
  /** Null while the asset is loading. */
  assetName: string | null
  /** Correcting a past valuation rather than recording a new one. */
  correcting?: boolean
  currency: string | null
  /** Null until the asset is loaded, or when the valuation to correct is not there. */
  start: ValuationStart | null
  pending: boolean
  outcome: ValuationWriteFailure | null
  /** Something differs from what the form opened with. A new value that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetryLoad?: () => void
  onSave: (value: ManualAssetValuationWrite) => Promise<void>
}>) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const formatMoney = useFormatMoney()
  // Null until the reader changes the field.
  const [typedValue, setValue] = useState<string | null>(null)
  const [typedDate, setDate] = useState<string | null>(null)
  const [typedNote, setNote] = useState<string | null>(null)
  const today = localToday()
  const startValue = start?.value == null ? '' : formatNumberInput(start.value, locale)
  const startDate = start?.kind === 'correction' ? start.date : today
  const startNoteText = start?.kind === 'correction' ? start.note ?? '' : ''
  const value = typedValue ?? startValue
  const date = typedDate ?? startDate
  const note = typedNote ?? startNoteText
  const changed = value !== startValue || date !== startDate || note !== startNoteText
  const unsent = useChangedSinceSent([value, date, note], !correcting && (outcome === 'network-ambiguous' || outcome === 'invalid-response'))
  useReportDirty(changed && unsent, onDirtyChange)
  const wireValue = toWireDecimalInput(value, locale)
  const result = buildValuationPayload({ value: wireValue, date, note })
  const startNote = start?.kind === 'new' && start.value !== null && start.valuedOn !== null && currency
    ? t(start.estimated ? 'manualAssetValuation.startsFromEstimate' : 'manualAssetValuation.startsFrom', { amount: formatMoney(start.value, { locale, currency }), date: formatDay(start.valuedOn, locale) })
    : null
  const dateError = !result.success && result.invalidFields.has('date')
    ? t('manualAssetCreate.fieldErrors.date')
    // A date left as it was saved is not checked: further east that day may already have begun.
    : date > today && !(start?.kind === 'correction' && date === start.date) ? t('manualAssetValuation.futureDate') : undefined
  const valueError = value.trim() !== '' && !result.success && result.invalidFields.has('value')
    ? Number(wireValue) > MAX_MANUAL_ASSET_VALUE
      ? t('manualAssetCreate.fieldErrors.amountLimit', { max: formatNumber(MAX_MANUAL_ASSET_VALUE, locale) })
      : t('manualAssetCreate.fieldErrors.value')
    : null
  const saveDisabled = !result.success || Boolean(dateError) || pending || assetName === null || (correcting && start === null)
  const submit = () => {
    if (!result.success || saveDisabled) return
    void onSave(result.payload)
  }
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={submit}
        saveDisabled={saveDisabled}
        saveLabel={pending ? t('manualAssetValuation.saving') : t('manualAssetValuation.save')}
        saving={pending}
        title={correcting ? t('manualAssetValuation.editTitle') : t('manualAssetValuation.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {onRetryLoad ? (
            <View style={styles.retry}>
              <Notice message={t('manualAssetDetail.errorTitle')} tone="destructive" />
              <Button label={t('common.retry')} onPress={onRetryLoad} variant="secondary" />
            </View>
          ) : null}
          {assetName ? <Text tone="muted" variant="meta">{assetName}</Text> : null}
          <AmountEntry
            accessibilityLabel={t('manualAssetValuation.value')}
            caption={t('manualAssetValuation.value')}
            currency={currency}
            editable={!pending}
            error={valueError}
            locale={locale}
            onChangeText={setValue}
            value={value}
          />
          {startNote ? <Text testID="valuation-start" tone="muted" variant="meta">{startNote}</Text> : null}
          <FormGroup>
            <DateField key="date" appearance="row" disabled={pending} error={dateError} label={t('manualAssetValuation.date')} maximumDate={today} onChange={(next) => setDate(next ?? today)} value={date} />
            <FormTextRow key="note" accessibilityLabel={t('manualAssetValuation.noteOptional')} editable={!pending} label={t('manualAssetValuation.note')} maxLength={2000} onChangeText={setNote} placeholder={t('manualAssetValuation.notePlaceholder')} value={note} />
          </FormGroup>
          {/* About recording a value: a correction onto another valuation's date is refused, not swapped in. */}
          {correcting ? null : <Text tone="muted" variant="meta">{t('manualAssetValuation.description')}</Text>}
          {outcome ? <Notice scrollIntoView message={t(`manualAssets.failures.${outcome}`)} tone="destructive" /> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  retry: { gap: themeTokens.spacing[2] },
})
