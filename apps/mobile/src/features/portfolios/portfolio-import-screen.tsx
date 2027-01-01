import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native'

import { ImportGuidance } from '@/features/imports/import-guidance'
import { BackControl } from '@/components/ui/back-control'
import { pageColumn } from '@/components/ui/content-column'
import { useFigureRow } from '@/components/ui/figure-row'
import { FormGroup, FormSelectRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { ColumnMatchNotice } from '@/features/imports/column-match-notice'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'

import { PortfolioImportAssetReviewStep } from './portfolio-import-asset-review-step'
import { groupsNeedingReview, type PortfolioImportExistingAsset } from './portfolio-import-asset-review-view-model'
import { PortfolioButton, type PortfolioPalette } from './portfolio-form-parts'
import { chooseImportColumn, confirmedImportSources, IMPORT_CURRENCY_CHOICES, importColumnChoices, importColumnsWrite, importDirectionChoices, isImportColumnsComplete, isOnlyImportDirectionMissing, type PortfolioImportColumnField, type PortfolioImportColumnsWrite } from './portfolio-import-columns'
import type { PortfolioImportAssetMappingDecision, PortfolioImportPreviewDto } from './portfolio-import-contract'
import type { PortfolioImportPhase } from './use-portfolio-import'

export type PortfolioImportScreenProps = Readonly<{
  state: PortfolioImportPhase
  onPickFile: () => void | Promise<void>
  onConfirm: () => void | Promise<void>
  onReset: () => void
  onRetryPreview: () => void | Promise<void>
  onSubmitColumns: (columns: PortfolioImportColumnsWrite) => void | Promise<void>
  /** Asks for the columns again on the same upload. */
  onRetryMatch: () => void | Promise<void>
  onBack: () => void
  onResolveAssetGroups: (decisions: readonly PortfolioImportAssetMappingDecision[]) => void | Promise<void>
  resolvingAssetGroups: boolean
  /** Holdings already in the portfolio, offered as mapping targets in the asset review. */
  existingAssets?: readonly PortfolioImportExistingAsset[]
  /** Whether columns or assets were chosen by hand and not sent yet. */
  onDirtyChange?: (dirty: boolean) => void
  palette: PortfolioPalette
}>

const IN_PROGRESS_PHASES: ReadonlySet<PortfolioImportPhase['phase']> = new Set(['uploading', 'parsing', 'mapping', 'confirming'])

export function PortfolioImportScreen({ state, onPickFile, onConfirm, onReset, onRetryPreview, onSubmitColumns, onRetryMatch, onBack, onResolveAssetGroups, resolvingAssetGroups, existingAssets = [], onDirtyChange, palette }: PortfolioImportScreenProps) {
  const { t } = useTranslation()
  // Two consecutive retries can fail with the same message. Announce each answer.
  // Columns that come back after a save that failed have that to say instead.
  const failedMatch = (state.phase === 'failed' || (state.phase === 'columns' && !state.invalid && !state.unsent)) && state.matchProblem === 'match_failed' ? state : null
  useEffect(() => {
    if (failedMatch) AccessibilityInfo.announceForAccessibility(t('columnMatch.failed'))
  }, [failedMatch, t])

  const busy = IN_PROGRESS_PHASES.has(state.phase)
  const reviewGroups = state.phase === 'review' ? groupsNeedingReview(state.preview.assetGroups) : []

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <View style={styles.header}>
            <BackControl fallback="/portfolio" label={t('portfolioImport.back')} onPress={onBack} disabled={busy} />
            <View style={styles.heading}>
              <PageHeader palette={palette}
            instruction={t('portfolioImport.helper')} title={t('portfolioImport.title')} />
            </View>
          </View>

          {state.phase === 'idle' ? (
            <PortfolioButton label={t('portfolioImport.chooseFile')} onPress={onPickFile} palette={palette} />
          ) : null}

          {busy ? (
            <Text accessibilityLiveRegion="polite" accessibilityRole="progressbar" accessibilityLabel={t(`portfolioImport.phases.${state.phase}`)} style={[styles.helper, { color: palette.mutedForeground }]}>
              {t(`portfolioImport.phases.${state.phase}`)}
            </Text>
          ) : null}

          {busy && state.phase !== 'confirming' ? (
            <PortfolioButton label={t('common.cancel')} onPress={onReset} secondary palette={palette} />
          ) : null}

          {state.phase === 'columns' ? (
            <ManualColumns state={state} onSubmit={onSubmitColumns} onRetryMatch={onRetryMatch} onReset={onReset} onDirtyChange={onDirtyChange} palette={palette} />
          ) : null}

          {state.phase === 'review' ? (
            <View style={styles.form}>
              <ImportSummary preview={state.preview} palette={palette} />
              <NotTradeRows reasons={state.preview.summary.skippedRowReasons ?? []} palette={palette} />
              {reviewGroups.length > 0 ? (
                <PortfolioImportAssetReviewStep
                  // A new set of open groups (a refetched preview) starts from fresh choices, but for
                  // what is left of a save that stopped halfway.
                  key={groupsNeedingReview((state.chosenFor ?? state.preview).assetGroups).map((group) => group.id).join(',')}
                  groups={reviewGroups}
                  existingAssets={existingAssets}
                  palette={palette}
                  busy={resolvingAssetGroups}
                  unknownTickers={state.unknownTickers}
                  onSubmit={onResolveAssetGroups}
                  onDirtyChange={onDirtyChange}
                />
              ) : !state.preview.summary.canConfirm ? (
                <Text accessibilityRole="alert" style={[styles.alert, { color: palette.destructive }]}>
                  {t(state.preview.summary.needsAssetReviewRows > 0 ? 'portfolioImport.needsAssetReview' : 'portfolioImport.nothingToImport')}
                </Text>
              ) : null}
              {state.unsent ? (
                <Text accessibilityRole="alert" style={[styles.alert, { color: palette.destructive }]}>{t('portfolioImport.failures.network')}</Text>
              ) : null}
              <View style={styles.actions}>
                <PortfolioButton label={t('portfolioImport.startOver')} onPress={onReset} palette={palette} secondary disabled={resolvingAssetGroups} />
                <PortfolioButton label={t('portfolioImport.confirm')} onPress={onConfirm} palette={palette} disabled={!state.preview.summary.canConfirm || resolvingAssetGroups} />
              </View>
            </View>
          ) : null}

          {state.phase === 'succeeded' ? (
            <View style={styles.form}>
              <Text accessibilityRole="alert" style={[styles.success, { color: palette.foreground }]}>
                {t(state.preview.status === 'partial' ? 'portfolioImport.partial' : 'portfolioImport.succeeded', { count: state.preview.summary.importedRows || state.preview.summary.readyRows })}
              </Text>
              <FailedRows rows={state.preview.rows.failed ?? []} palette={palette} />
              <PortfolioButton label={t('portfolioImport.done')} onPress={onBack} palette={palette} />
            </View>
          ) : null}

          {state.phase === 'failed' ? (
            <View style={styles.form}>
              {failedMatch ? null : (
                <Text accessibilityRole="alert" style={[styles.alert, { color: palette.destructive }]}>
                  {state.failureReason ?? t(`portfolioImport.failures.${state.reason}`)}
                </Text>
              )}
              {['unmapped-columns', 'processing-failed', 'general'].includes(state.reason) ? <ImportGuidance format="broker" /> : null}
              {state.reason === 'commitPending' ? (
                <PortfolioButton label={t('portfolioImport.done')} onPress={onBack} palette={palette} />
              ) : ['timeout', 'preview-recover', 'parse-error-description'].includes(state.reason) ? (
                <>
                  <PortfolioButton label={t('portfolioImport.recheck')} onPress={onRetryPreview} palette={palette} />
                  <PortfolioButton label={t('portfolioImport.startOver')} onPress={onReset} palette={palette} secondary />
                </>
              ) : state.matchProblem ? (
                <>
                  <ColumnMatchNotice
                    reason={state.matchProblem}
                    onRetry={onRetryMatch}
                    stillUnverified={state.matchRetried}
                  />
                  <PortfolioButton label={t('portfolioImport.startOver')} onPress={onReset} palette={palette} secondary />
                </>
              ) : (
                <PortfolioButton label={t('portfolioImport.tryAgain')} onPress={onReset} palette={palette} />
              )}
            </View>
          ) : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

const fields = [
  'transactionDate', 'transactionType', 'quantity', 'currency', 'unitPrice', 'totalAmount',
  'isin', 'ticker', 'assetName', 'brokerExchange', 'feeAmount', 'externalTransactionId',
] as const

function ManualColumns({ state, onSubmit, onRetryMatch, onReset, onDirtyChange, palette }: {
  state: Extract<PortfolioImportPhase, { phase: 'columns' }>
  onSubmit: PortfolioImportScreenProps['onSubmitColumns']
} & Pick<PortfolioImportScreenProps, 'onReset' | 'onRetryMatch' | 'onDirtyChange' | 'palette'>) {
  const { t } = useTranslation()
  const [values, setValues] = useState(() => importColumnChoices(state.initial))
  const matched = importColumnChoices(state.matched)
  useReportDirty(fields.some((key) => values[key] !== matched[key]), onDirtyChange)
  const selected = new Set(Object.values(values).filter(Boolean))
  const none = t('portfolioImport.not-mapped')
  const optionsFor = (field: PortfolioImportColumnField) => {
    const columns = state.columns
      .filter((name) => name && (name === values[field] || !selected.has(name)))
      .map((name) => ({ value: name, label: name }))
    const directions = field === 'transactionType' ? importDirectionChoices(values).map(({ labelKey, value }) => ({ value, label: t(labelKey) })) : []
    // The file's few remaining columns come before the long list of currencies.
    const currencies = field === 'currency' ? IMPORT_CURRENCY_CHOICES.map(({ currency, value }) => ({ value, label: t('portfolioImport.fixed-currency', { currency }) })) : []
    return [{ value: '', label: none }, ...directions, ...columns, ...currencies]
  }
  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.foreground }]}>{t('portfolioImport.mapping-title')}</Text>
      {state.matchProblem && selected.size === 0 ? (
        <ColumnMatchNotice reason={state.matchProblem} onRetry={onRetryMatch} stillUnverified={state.matchRetried} />
      ) : state.canAskAi && selected.size === 0 ? (
        <>
          <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('portfolioImport.ai-hint')}</Text>
          <PortfolioButton label={t('portfolioImport.ai-action')} onPress={onRetryMatch} palette={palette} secondary />
        </>
      ) : null}
      {state.invalid ? <Text accessibilityRole="alert" style={[styles.alert, { color: palette.destructive }]}>{t('portfolioImport.mapping-error-description')}</Text> : null}
      {state.unsent ? <Text accessibilityRole="alert" style={[styles.alert, { color: palette.destructive }]}>{t('portfolioImport.failures.network')}</Text> : null}
      {state.columns.length ? (
        <>
          <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('portfolioImport.manualHint')}</Text>
          <FormGroup>
            {fields.map((key) => (
              <FormSelectRow
                key={key}
                label={t(`portfolioImport.columns.${key}`)}
                value={values[key] ?? ''}
                placeholder={none}
                options={optionsFor(key)}
                searchable={key === 'currency'}
                hint={key === 'transactionType' && isOnlyImportDirectionMissing(values) ? t('portfolioImport.direction-missing') : null}
                onChange={(value) => setValues(chooseImportColumn(values, key, value))}
              />
            ))}
          </FormGroup>
          <PortfolioButton label={t('portfolioImport.mapping-save')} onPress={() => onSubmit(importColumnsWrite(values))} disabled={!isImportColumnsComplete(values)} palette={palette} />
        </>
      ) : <Text style={[styles.helper, { color: palette.mutedForeground }]}>{t('portfolioImport.failures.unmapped-columns')}</Text>}
      <PortfolioButton label={t('portfolioImport.startOver')} onPress={onReset} secondary palette={palette} />
    </View>
  )
}

function ImportSummary({ preview, palette }: { preview: PortfolioImportPreviewDto; palette: PortfolioPalette }) {
  const { t } = useTranslation()
  const { readyTrades, ...summary } = preview.summary
  const { currency, direction } = confirmedImportSources(preview.columnMapping?.confirmed)
  return (
    <View style={[styles.card, { borderColor: palette.border, backgroundColor: palette.muted }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.foreground }]}>{t('portfolioImport.reviewTitle')}</Text>
      <SummaryRow label={t('portfolioImport.readyRows')} value={summary.readyRows} palette={palette} />
      {readyTrades ? (
        <>
          <SummaryRow label={t('portfolioImport.readyTrades.buys')} value={readyTrades.buys} palette={palette} />
          <SummaryRow label={t('portfolioImport.readyTrades.sales')} value={readyTrades.sales} palette={palette} />
          {readyTrades.dividends > 0 ? <SummaryRow label={t('portfolioImport.readyTrades.dividends')} value={readyTrades.dividends} palette={palette} /> : null}
        </>
      ) : null}
      <SummaryRow label={t('portfolioImport.duplicateRows')} value={summary.duplicateRows} palette={palette} />
      <SummaryRow label={t('portfolioImport.invalidRows')} value={summary.invalidRows} palette={palette} />
      <SummaryRow label={t('portfolioImport.needsAssetReviewRows')} value={summary.needsAssetReviewRows} palette={palette} />
      {/* An API without the counts leaves a fixed type out of its preview: what else it names may not decide. */}
      {readyTrades && direction ? <MappingRow label={t('portfolioImport.columns.transactionType')} value={'column' in direction ? direction.column : t(direction.labelKey)} palette={palette} /> : null}
      {currency ? <MappingRow label={t('portfolioImport.columns.currency')} value={t('portfolioImport.fixed-currency', { currency })} palette={palette} /> : null}
    </View>
  )
}

const NOT_TRADE_KINDS = ['cash_movement', 'fee', 'withheld_tax', 'stock_split', 'transfer', 'interest', 'currency_conversion', 'card_activity'] as const
type NotTradeKind = (typeof NOT_TRADE_KINDS)[number]
const isNotTradeKind = (reason: string): reason is NotTradeKind => (NOT_TRADE_KINDS as readonly string[]).includes(reason)

/** The kinds of row the import left out as not trades, such as money paid in or fees, with how many of each. */
function NotTradeRows({ reasons, palette }: { reasons: { reason: string; rows: number }[]; palette: PortfolioPalette }) {
  const { t } = useTranslation()
  // A kind this app does not know yet is left out rather than shown as a raw code.
  const known = reasons.flatMap((entry) => (isNotTradeKind(entry.reason) ? [{ reason: entry.reason, rows: entry.rows }] : []))
  if (known.length === 0) return null
  return (
    <View style={[styles.card, { borderColor: palette.border, backgroundColor: palette.muted }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.foreground }]}>{t('portfolioImport.notTradesTitle')}</Text>
      {known.map((entry) => (
        <SummaryRow key={entry.reason} label={t(`portfolioImport.notTrades.${entry.reason}`)} value={entry.rows} palette={palette} />
      ))}
    </View>
  )
}

function FailedRows({ rows, palette }: { rows: PortfolioImportPreviewDto['rows']['duplicate']; palette: PortfolioPalette }) {
  const { t } = useTranslation()
  if (rows.length === 0) return null
  return (
    <View style={[styles.card, { borderColor: palette.border, backgroundColor: palette.muted }]}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: palette.foreground }]}>{t('portfolioImport.failedRowsTitle')}</Text>
      {rows.map((row) => {
        const label = t('portfolioImport.failedRow', { row: row.rowNumber })
        const reason = row.failureReason ?? t('portfolioImport.failedRowNoReason')
        return (
          <View key={row.id} accessible accessibilityLabel={`${label}: ${reason}`} testID="portfolio-import-failed-row" style={styles.failedRow}>
            <Text style={[styles.failedRowNumber, { color: palette.foreground }]}>{label}</Text>
            <Text style={[styles.helper, { color: palette.mutedForeground }]}>{reason}</Text>
          </View>
        )
      })}
    </View>
  )
}

/** What the mapping settled for every row, in the words of its choice. A long one goes below its label. */
function MappingRow({ label, value, palette }: { label: string; value: string; palette: PortfolioPalette }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.summaryRow, styles.mappingRow]}>
      <Text style={[styles.helper, { color: palette.mutedForeground }]}>{label}</Text>
      <Text style={[styles.helper, { color: palette.foreground }]}>{value}</Text>
    </View>
  )
}

function SummaryRow({ label, value, palette }: { label: string; value: number; palette: PortfolioPalette }) {
  const line = useFigureRow(label, 'body')
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={[styles.summaryRow, line.row]}>
      <Text style={[styles.helper, { color: palette.mutedForeground }, line.name]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: palette.foreground }, line.figure]}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding },
  page: { ...pageColumn, gap: themeTokens.layout.blockGap },
  header: { alignItems: 'flex-start', gap: themeTokens.spacing[2] },
  heading: { alignSelf: 'stretch', gap: themeTokens.spacing[1] },
  helper: { ...textStyles.body },
  form: { gap: themeTokens.spacing[4] },
  card: { borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4], gap: themeTokens.spacing[2] },
  sectionTitle: { ...textStyles.section },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', columnGap: themeTokens.spacing[3] },
  mappingRow: { flexWrap: 'wrap', columnGap: themeTokens.spacing[4] },
  summaryValue: { ...textStyles.amount },
  failedRow: { gap: themeTokens.spacing[1] },
  failedRowNumber: { ...textStyles.bodyStrong },
  alert: { ...textStyles.body },
  success: { ...textStyles.action },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[3] },
})
