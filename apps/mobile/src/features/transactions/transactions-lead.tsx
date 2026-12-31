import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { TransactionsLeadData } from './use-transactions-lead'

/**
 * Web's `TransactionsLead`: what came in and went out over the dates shown, how many rows the
 * list holds and, when anything waits for review, that count as the link to it.
 */
export function TransactionsLead({
  data,
  viewTotal,
  locale,
  onReview,
  reviewDisabled = false,
}: {
  data: TransactionsLeadData
  viewTotal: number | null
  locale: string
  onReview: () => void
  reviewDisabled?: boolean
}) {
  const { t } = useTranslation()
  const flows = data.flows
  // The currency the sums' own response names; nothing is shown in it until they load.
  const currency = flows.status === 'loaded' ? flows.value.currency : null
  const moneyIn = flows.status === 'loaded' ? flows.value.moneyIn : null
  const count = data.reviewCount.status === 'loaded' ? data.reviewCount.value : 0
  const format = (value: number) => formatNumber(value, locale)
  return (
    <View style={styles.lead} testID="transactions-lead">
      <LeadStats>
        <LeadStat label={t('transactions.moneyIn')}>
          {flows.status === 'loading' ? <Skeleton /> : <Amount currency={currency} delta={moneyIn !== null && moneyIn > 0} locale={locale} size="amountLarge" value={moneyIn} />}
        </LeadStat>
        <LeadStat label={t('transactions.moneyOut')}>
          {flows.status === 'loading' ? <Skeleton /> : <Amount currency={currency} locale={locale} size="amountLarge" value={flows.status === 'loaded' ? -flows.value.moneyOut : null} />}
        </LeadStat>
        <LeadStat label={t('transactions.inView')}><Text variant="amountLarge">{viewTotal === null ? '—' : format(viewTotal)}</Text></LeadStat>
        {count > 0 ? (
          <LeadStat label={t('transactions.needsReview')}>
            <Pressable
              accessibilityLabel={`${t('transactions.needReviewCount', { count })}. ${t('transactions.reviewLink')}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: reviewDisabled }}
              disabled={reviewDisabled}
              hitSlop={{ top: 24, bottom: 8, left: 8, right: 24 }}
              onPress={onReview}
              style={({ pressed }) => [reviewDisabled && styles.disabled, pressed && styles.pressed]}
            >
              <Text style={styles.underline} tone="warning" variant="amountLarge">{format(count)}</Text>
            </Pressable>
          </LeadStat>
        ) : null}
      </LeadStats>
      <Text tone="muted" variant="label">{t('transactions.flowsCaption')}</Text>
      {flows.status === 'loaded' ? <UnconvertedAmountsNote completeness={flows.value.completeness} /> : null}
    </View>
  )
}

function Skeleton() {
  const palette = usePalette()
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.skeleton, { backgroundColor: palette.muted }]} />
}

const styles = StyleSheet.create({
  lead: { gap: themeTokens.spacing[3] },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.72 },
  underline: { textDecorationLine: 'underline' },
  skeleton: { height: 24, width: 104, borderRadius: themeTokens.radius.sm },
})
