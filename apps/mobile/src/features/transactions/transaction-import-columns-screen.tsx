import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from 'react-native'

import { Amount, MISSING } from '@/components/ui/amount'
import { ImportGuidance } from '@/features/imports/import-guidance'
import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormGroup, FormSwitchRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { ColumnMatchNotice, type ColumnMatchProblem } from '@/features/imports/column-match-notice'
import { usePalette } from '@/theme/use-palette'

import { SelectField } from './select-field'
import { amountLayoutOf, canImportPreview, isStatementMappingComplete, setStatementAmountLayout, setStatementColumn, type StatementAmountLayout } from './statement-mapping'
import type { StatementMapping, StatementPreviewDto } from './transaction-import-contract'
import { formatImportDay } from './transaction-import-day'
import type { TransactionImportColumnsPhase } from './use-transaction-import'

export type TransactionImportColumnsScreenProps = Readonly<{
  state: TransactionImportColumnsPhase
  locale: string
  onMappingChange: (mapping: StatementMapping) => void
  /** Read the file again after a read that failed. */
  onRetryRead: () => void
  /** Ask for the columns again, when AI did not match them. */
  onRetryMatch: () => void
  onContinue: () => void | Promise<void>
  onChooseAnother: () => void
  onBack: () => void
}>

/** What a new try at the match is spoken as, when it found none. */
const RETRY_ANSWER = {
  ai_allowance_exhausted: 'columnMatch.allowance.title',
  email_verification_required: 'columnMatch.verifyEmail.notYet',
  match_failed: 'columnMatch.failed',
} as const satisfies Record<ColumnMatchProblem, string>

/** A picker's "none" option; columns are numbered from 0. */
const NO_COLUMN = -1

/**
 * How a statement reads before it is staged (web's StatementPreview at phone width): how many
 * transactions over which dates, how the columns were found, the first few rows, and the column
 * pickers to correct it. The pickers are open from the start when the columns were not found.
 */
export function TransactionImportColumnsScreen({ state, locale, onMappingChange, onRetryRead, onRetryMatch, onContinue, onChooseAnother, onBack }: TransactionImportColumnsScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { busy, failure, mapping, preview, unmatched } = state
  const [adjusting, setAdjusting] = useState(preview.source === 'none' || preview.ambiguousDateFormat || !!preview.ambiguousDecimalSeparator || !!preview.ambiguousDirection)
  const incomplete = mapping && !isStatementMappingComplete(mapping)
  const incompleteHint = t(preview.ambiguousDirection ? 'transactionImport.columns.ambiguousDirection' : 'transactionImport.columns.source.none')
  const readFailed = failure?.step === 'read'
  const canReadAgain = readFailed && isStatementMappingComplete(mapping)
  // Once the person's own columns read rows, there is nothing left to match; a full set that failed is read again instead.
  const matchable = unmatched && !canReadAgain && (readFailed || preview.totalRows === 0) ? unmatched : null

  // Each read's result, or why it failed, is spoken: a live region would do it on Android only.
  const announcement = busy ? null
    : matchable?.retried && failure?.step !== 'match' ? t(RETRY_ANSWER[matchable.problem])
      : failure ? t(`transactionImport.failures.${failure.reason}`)
        : incomplete ? incompleteHint : summaryLines(preview, locale, t).join(' ')
  useEffect(() => {
    if (announcement) AccessibilityInfo.announceForAccessibility(announcement)
  }, [announcement])

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={styles.content} testID="transaction-import-columns">
        <View style={styles.page}>
          <BackControl disabled={busy === 'starting'} fallback="/accounts/transactions" onPress={onBack} />
          <PageHeader title={t('transactionImport.title')} />
          <Text numberOfLines={1} variant="metaStrong">{state.fileName}</Text>

          {readFailed ? null : incomplete ? (
            <Text tone="muted" variant="meta">{incompleteHint}</Text>
          ) : <PreviewSummary locale={locale} preview={preview} />}

          {failure ? (
            <Notice
              action={canReadAgain ? <Button disabled={busy !== null} label={t('transactionImport.tryAgain')} onPress={onRetryRead} size="sm" variant="outline" /> : undefined}
              message={t(`transactionImport.failures.${failure.reason}`)}
              // The pickers and Continue are below it, often a screen away.
              scrollIntoView
              tone="destructive"
            />
          ) : null}

          {readFailed || (preview.source === 'none' && !canReadAgain) ? <ImportGuidance format="statement" /> : null}

          {matchable ? (
            <ColumnMatchNotice
              onRetry={onRetryMatch}
              reason={matchable.problem}
              retrying={busy === 'matching'}
              stillUnverified={matchable.retried && matchable.problem === 'email_verification_required'}
            />
          ) : null}

          {mapping ? (
            <View style={styles.block}>
              {adjusting ? (
                <ColumnPickers disabled={busy !== null} headers={preview.headers} mapping={mapping} onChange={onMappingChange} />
              ) : (
                <View style={styles.inline}>
                  <Button disabled={busy !== null} label={t('transactionImport.columns.adjust')} onPress={() => setAdjusting(true)} size="sm" variant="outline" />
                </View>
              )}
            </View>
          ) : null}
        </View>
      </FormScrollView>

      <View style={[styles.footer, { borderTopColor: palette.border, backgroundColor: palette.background }]}>
        {busy === 'reading' ? (
          <View accessible accessibilityLabel={t('transactionImport.phases.reading')} accessibilityRole="progressbar" style={styles.progress}>
            <ActivityIndicator color={palette.mutedForeground} size="small" />
            <Text tone="muted" variant="meta">{t('transactionImport.phases.reading')}</Text>
          </View>
        ) : null}
        <Button
          block
          disabled={busy !== null || readFailed || !canImportPreview(preview, mapping)}
          label={t('transactionImport.columns.continue')}
          loading={busy === 'starting'}
          onPress={onContinue}
        />
        <Button block disabled={busy === 'starting'} label={t('transactionImport.columns.chooseAnother')} onPress={onChooseAnother} variant="ghost" />
      </View>
    </SafeAreaView>
  )
}

/** What the file reads as, a line each: the transactions found first, when there are any. */
function summaryLines(preview: StatementPreviewDto, locale: string, t: TFunction): string[] {
  const hasRows = preview.totalRows > 0
  const found = t('transactionImport.columns.found', { count: preview.totalRows })
  const range = preview.firstDate && preview.lastDate
    ? t('transactionImport.columns.range', { from: formatImportDay(preview.firstDate, locale), to: formatImportDay(preview.lastDate, locale) })
    : null
  return [
    hasRows ? (range ? `${found}, ${range}` : found) : null,
    sourceLine(preview, t),
    preview.ambiguousDirection ? t('transactionImport.columns.ambiguousDirection') : null,
    preview.invalidRows > 0 ? t('transactionImport.columns.invalidRows', { count: preview.invalidRows }) : null,
    preview.ambiguousDateFormat && hasRows ? t(`transactionImport.columns.ambiguousDates.${preview.mapping?.dateFormat ?? 'DMY'}`) : null,
    preview.ambiguousDecimalSeparator && hasRows ? t(preview.mapping?.decimalSeparator === ',' ? 'transactionImport.columns.decimalComma' : 'transactionImport.columns.decimalPoint') : null,
  ].filter((line) => line !== null)
}

/** How the columns were found, or that none of the rows read with the ones chosen. */
function sourceLine(preview: StatementPreviewDto, t: TFunction): string | null {
  const { source } = preview
  if (source === 'unknown') return null
  if (preview.format === 'generic-csv') return t('transactionImport.columns.source.template')
  if (source === 'bank') return preview.bankName ? t('transactionImport.columns.source.bank', { bank: preview.bankName }) : null
  if (source !== 'none' && preview.totalRows === 0) return t('transactionImport.columns.nothingRead')
  return t(`transactionImport.columns.source.${source}`)
}

function PreviewSummary({ preview, locale }: { preview: StatementPreviewDto; locale: string }) {
  const { t } = useTranslation()
  const hasRows = preview.totalRows > 0
  return (
    <View style={styles.block}>
      <View style={styles.lines}>
        {summaryLines(preview, locale, t).map((line, index) => (
          <Text key={index} tone={hasRows && index === 0 ? 'default' : 'muted'} variant={hasRows && index === 0 ? 'bodyStrong' : 'meta'}>{line}</Text>
        ))}
      </View>
      {hasRows ? (
        <List divided testID="transaction-import-sample">
          {preview.sample.map((row, index) => (
            <ListRow
              figure={<Amount currency={row.currency} delta locale={locale} maximumFractionDigits={4} size="amount" value={row.amount} />}
              key={index}
              meta={[formatImportDay(row.date, locale)]}
              title={row.description.trim() || MISSING}
            />
          ))}
        </List>
      ) : null}
    </View>
  )
}

function ColumnPickers({ headers, mapping, onChange, disabled }: {
  headers: readonly string[]
  mapping: StatementMapping
  onChange: (mapping: StatementMapping) => void
  disabled: boolean
}) {
  const { t } = useTranslation()
  // The columns say which layout the file has; with no amount column picked yet, the person's choice does.
  const [chosenLayout, setChosenLayout] = useState<StatementAmountLayout>('one')
  const { amount, credit, debit } = mapping.columns
  const layout = amount === undefined && debit === undefined && credit === undefined ? chosenLayout : amountLayoutOf(mapping)
  const columns = headers.map((header, index) => ({ value: index, label: header }))

  // Reading the file again for the choice it was already read with would only spend a request.
  const change = <T,>(next: T, current: T, apply: () => StatementMapping) => {
    if (next !== current) onChange(apply())
  }

  const column = (field: 'amount' | 'credit' | 'date' | 'debit' | 'description' | 'direction', optional = false) => {
    const value = mapping.columns[field]
    return (
      <SelectField
        disabled={disabled}
        label={t(`transactionImport.columns.fields.${field}`)}
        onChange={(picked) => {
          const next = picked === NO_COLUMN ? null : picked
          // Clearing the last of the two columns leaves both pickers there to pick again.
          if (field === 'debit' || field === 'credit') setChosenLayout('two')
          change(next, value ?? null, () => setStatementColumn(mapping, field, next))
        }}
        options={optional ? [{ value: NO_COLUMN, label: t('transactionImport.columns.none') }, ...columns] : columns}
        placeholder={t('transactionImport.columns.pick')}
        value={value ?? (optional ? NO_COLUMN : null)}
      />
    )
  }

  return (
    <View style={styles.block} testID="transaction-import-column-pickers">
      <Text accessibilityRole="header" variant="bodyStrong">{t('transactionImport.columns.adjust')}</Text>
      {column('date')}
      {column('description')}
      <SelectField
        disabled={disabled}
        label={t('transactionImport.columns.amountLayout')}
        onChange={(next) => change(next, layout, () => { setChosenLayout(next); return setStatementAmountLayout(mapping, next) })}
        options={[
          { value: 'one', label: t('transactionImport.columns.amountOne') },
          { value: 'two', label: t('transactionImport.columns.amountTwo') },
        ]}
        placeholder={t('transactionImport.columns.pick')}
        value={layout}
      />
      {layout === 'two' ? <>{column('debit', true)}{column('credit', true)}</> : <>{column('amount')}{column('direction', true)}</>}
      <SelectField
        disabled={disabled}
        label={t('transactionImport.columns.dateFormat')}
        onChange={(next) => change(next, mapping.dateFormat, () => ({ ...mapping, dateFormat: next }))}
        options={[
          { value: 'DMY', label: t('transactionImport.review.dayFirst') },
          { value: 'MDY', label: t('transactionImport.review.monthFirst') },
          { value: 'YMD', label: t('transactionImport.columns.yearFirst') },
        ]}
        placeholder={t('transactionImport.columns.pick')}
        value={mapping.dateFormat}
      />
      <SelectField
        disabled={disabled}
        label={t('transactionImport.columns.numberFormat')}
        onChange={(next) => change(next, mapping.decimalSeparator, () => ({ ...mapping, decimalSeparator: next }))}
        options={[
          { value: ',', label: '1.234,56' },
          { value: '.', label: '1,234.56' },
        ]}
        placeholder={t('transactionImport.columns.pick')}
        value={mapping.decimalSeparator}
      />
      <FormGroup>
        <FormSwitchRow
          disabled={disabled}
          label={t('transactionImport.columns.invert')}
          onValueChange={(invertAmounts) => onChange({ ...mapping, invertAmounts })}
          value={mapping.invertAmounts}
        />
      </FormGroup>
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.spacing[6] },
  block: { gap: themeTokens.spacing[4] },
  lines: { gap: themeTokens.spacing[1] },
  inline: { flexDirection: 'row' },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: themeTokens.spacing[2] },
  footer: { gap: themeTokens.spacing[2], borderTopWidth: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingVertical: themeTokens.spacing[3] },
})
