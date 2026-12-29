import { CATEGORY_LIMIT, firstSpendingMonth, firstSpendingObservation, spendingIdentity } from '@wondermoney/shared/first-spending'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { EntityMark } from '@/components/ui/entity-mark'
import { IconButton } from '@/components/ui/icon-button'
import { Text } from '@/components/ui/text'
import { createCashflowEndpoint, createCategorySpendingEndpoint } from '@/features/account-insights/insights-contract'
import { cashflowKey, categorySpendingKey } from '@/features/account-insights/query-keys'
import { useInsightQuery } from '@/features/account-insights/use-insight-query'
import { useHousehold } from '@/features/household/use-household'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { TransactionFilters } from './transactions-contract'

type Props = { writable: boolean; onReview: (filters: TransactionFilters) => void }

export function FirstSpendingInsight({ writable, onReview }: Props) {
  const { runtime } = useProductRuntime()
  const household = useHousehold()
  const identity = spendingIdentity(household.data)
  const demo = useProfileDemoFlag()
  const { hidden } = usePrivacyMode()
  if (!runtime || hidden || demo !== false || household.isError || !identity) return null
  const scope = `${identity.key}.${runtime.principalId}`
  return <SpendingMonth key={scope} scope={scope} epoch={runtime.epochId} writable={writable && identity.canReview} onReview={onReview} />
}

type ScopedProps = Props & { epoch: number; scope: string }

function SpendingMonth({ scope, epoch, ...props }: ScopedProps) {
  const { dismissed, loaded, dismiss } = useTimedDismissal(scope, Number.MAX_SAFE_INTEGER)
  const through = new Date()
  through.setHours(23, 59, 59, 999)
  const range = { toDate: through.toISOString() }
  const history = useInsightQuery(createCashflowEndpoint(range), [...cashflowKey(epoch, range), scope], loaded && !dismissed)
  const month = firstSpendingMonth(history.data, through)
  if (!loaded || dismissed || history.isError || !month) return null
  return <Observation {...props} epoch={epoch} scope={scope} {...month} dismiss={dismiss} />
}

function Observation({ epoch, scope, fromDate, toDate, currency, writable, dismiss, onReview }: ScopedProps & {
  fromDate: Date; toDate: Date; currency: string; dismiss: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const palette = usePalette()
  const range = { fromDate: fromDate.toISOString(), toDate: toDate.toISOString() }
  const spending = useInsightQuery(createCategorySpendingEndpoint(range, CATEGORY_LIMIT), [...categorySpendingKey(epoch, range, CATEGORY_LIMIT), scope])
  const observation = spending.isError ? null : firstSpendingObservation(spending.data, currency)
  useTrackNudgeShown('first_spending', !!observation)
  if (!observation) return null
  const { top, review } = observation
  const period = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(fromDate)
  return (
    <View style={[styles.row, { borderTopColor: palette.border }]}>
      <View style={styles.content}>
        <Text tone="muted" variant="meta">{t('transactions.insight.top', { period })}</Text>
        <View style={styles.category}>
          <EntityMark {...(top.icon ? { icon: { name: top.icon, bgColor: top.bgColor, textColor: top.textColor } } : { glyph: 'tag' })} size="sm" />
          <Text style={styles.name} variant="metaStrong">{top.categoryKey === -1 ? t('transactions.uncategorized') : translateCategoryName(top.name, t, top.isSystemCategory)}</Text>
          <Amount value={top.amount} currency={currency} locale={locale} size="amount" />
        </View>
        {writable && review ? (
          <Button variant="link" label={t('transactions.insight.review')} onPress={() => {
            captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'first_spending' })
            onReview({ ...range, uncategorized: true, excludeNonSpending: true, excludeTransfers: true, direction: 'out' })
          }} />
        ) : null}
      </View>
      <IconButton icon="x" testID="dismiss-first-spending" accessibilityLabel={t('transactions.insight.dismiss')} onPress={() => {
        dismiss()
        captureAnalyticsEvent('in_app_nudge_interacted', { action: 'dismissed', nudge: 'first_spending' })
      }} />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: themeTokens.spacing[2], borderTopWidth: 1, paddingTop: themeTokens.spacing[3] },
  content: { flex: 1, gap: themeTokens.spacing[1], alignItems: 'flex-start' },
  category: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[2] },
  name: { flexShrink: 1 },
})
