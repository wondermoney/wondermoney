import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { LeadStat, LeadStats, LeadStatsSkeleton } from '@/components/ui/lead-stats'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { themeTokens } from '@/theme/tokens'

import type { MetricsSummary } from './metrics-summary'

export type MetricsSectionState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; summary: MetricsSummary | null; completeness?: AmountsCompleteness; currencyCode?: string; compare?: boolean }

/** What came in, went out and was left on the account this month, as the figures under its balance. */
export function MetricsStats({ state, currency, locale, testID }: { state: MetricsSectionState; currency: string | null; locale: string; testID?: string }) {
  const { t } = useTranslation()
  if (state.status === 'loading') return <LeadStatsSkeleton count={3} label={t('accountsOverview.inflow')} testID={testID} />
  if (state.status === 'error' || state.summary === null) {
    return <Text testID={testID} tone="muted" variant="meta">{t('accountsOverview.noMetrics')}</Text>
  }
  const { summary } = state
  const money = { currency: state.currencyCode ?? state.completeness?.currencyCode ?? currency, locale }
  return (
    <View style={styles.block} testID={testID}>
      <LeadStats note={t('accountsOverview.currentMonth')}>
        <LeadStat {...money} label={t('accountsOverview.inflow')} value={summary.inflowCurrent} />
        <LeadStat {...money} label={t('accountsOverview.outflow')} value={summary.outflowCurrent} />
        <LeadStat {...money} label={t('accountsOverview.saved')} value={summary.netSavings} />
      </LeadStats>
      <UnconvertedAmountsNote completeness={state.completeness} testID="account-metrics-unconverted" />
    </View>
  )
}

const styles = StyleSheet.create({ block: { gap: themeTokens.spacing[3] } })
