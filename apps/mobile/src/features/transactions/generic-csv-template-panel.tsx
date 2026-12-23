import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { shareReportCsv } from '@/features/reports/report-csv-export'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { buildGenericCsvTemplate, GENERIC_CSV_COLUMNS, GENERIC_CSV_OPTIONAL_COLUMNS, GENERIC_CSV_TEMPLATE_FILENAME } from './generic-csv-template'
import { transactionTypesEndpoint } from './manual-transaction-contract'
import { formatManualTransactionType } from './manual-transaction-types'
import { transactionTypesKey } from './use-manual-transaction-metadata'

/**
 * The CSV template's columns, its type codes and a template to share, for a person with no
 * statement export. A background step (muted), not a bordered box, so it reads as part of the
 * form rather than a card inside it.
 */
export function GenericCsvTemplatePanel() {
  const { t } = useTranslation()
  const palette = usePalette()
  const { runtime } = useProductRuntime()
  const [showTypeCodes, setShowTypeCodes] = useState(false)
  const [templateStatus, setTemplateStatus] = useState<'idle' | 'sharing' | 'error'>('idle')
  // The instance's type codes, for the code list and the template's example rows.
  const typesQuery = useQuery({
    queryKey: transactionTypesKey(runtime?.epochId ?? 0),
    queryFn: () => {
      if (!runtime) throw new Error('GenericCsvTemplatePanel requires an authenticated runtime')
      return runtime.apiClient.read(transactionTypesEndpoint)
    },
    enabled: !!runtime,
    retry: false,
  })
  const transactionTypes = typesQuery.data?.transactionTypes ?? []
  const typeCodes = transactionTypes.map((type) => ({ code: type.transactionTypeKey, label: formatManualTransactionType(t, type.name) }))

  const onShareTemplate = async () => {
    setTemplateStatus('sharing')
    try {
      await shareReportCsv(buildGenericCsvTemplate(transactionTypes), GENERIC_CSV_TEMPLATE_FILENAME)
      setTemplateStatus('idle')
    } catch {
      setTemplateStatus('error')
    }
  }

  return (
    <View testID="transaction-import-generic-format" style={[styles.panel, { backgroundColor: palette.muted }]}>
      <Text variant="meta">{t('transactionImport.generic.intro')}</Text>
      {GENERIC_CSV_COLUMNS.map((column) => (
        <View key={column} style={styles.column}>
          <Text variant="amount">
            {column}
            {GENERIC_CSV_OPTIONAL_COLUMNS.has(column) ? <Text tone="muted" variant="label">{` (${t('transactionImport.generic.optional')})`}</Text> : null}
          </Text>
          <Text tone="muted" variant="label">{t(`transactionImport.generic.columns.${column}`)}</Text>
        </View>
      ))}
      <View style={styles.inlineActions}>
        <Button
          disabled={templateStatus === 'sharing'}
          label={t(templateStatus === 'sharing' ? 'transactionImport.generic.templateSharing' : 'transactionImport.generic.template')}
          loading={templateStatus === 'sharing'}
          onPress={onShareTemplate}
          size="sm"
          variant="secondary"
        />
        {typeCodes.length > 0 ? (
          <Button
            label={t(showTypeCodes ? 'transactionImport.generic.hideTypeCodes' : 'transactionImport.generic.showTypeCodes')}
            onPress={() => setShowTypeCodes((shown) => !shown)}
            size="sm"
            variant="ghost"
          />
        ) : null}
      </View>
      {templateStatus === 'error' ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{t('transactionImport.generic.templateFailed')}</Text> : null}
      {showTypeCodes ? (
        <View accessibilityLabel={t('transactionImport.generic.typeCodes')} style={styles.typeCodes}>
          {typeCodes.map((type) => (
            <View key={type.code} style={styles.typeCode}>
              <Text style={styles.code} variant="amount">{String(type.code)}</Text>
              <Text style={styles.typeLabel} tone="muted" variant="meta">{type.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { gap: themeTokens.spacing[3], borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4] },
  column: { gap: 2 },
  typeCodes: { gap: themeTokens.spacing[1] },
  typeCode: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  code: { minWidth: 32 },
  typeLabel: { flex: 1 },
  inlineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
