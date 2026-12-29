import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { DateBlock } from '@/components/ui/date-block'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { themeTokens } from '@/theme/tokens'
import { InstallmentBadge } from '@/features/installments/installment-badge'

import type { AccountForecastDto } from './forecast-contract'

export type AccountForecastState =
  | { status: 'error' }
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { series: AccountForecastDto; status: 'loaded' }

/** The lowest the balance is expected to go, in one line under the balance and its line. */
export function ForecastLine({ days, hideUnavailable = false, locale, state }: { days: number; hideUnavailable?: boolean; locale: string; state: AccountForecastState }) {
  const { t } = useTranslation()
  if (state.status !== 'loaded' || !state.series.lowPoint || state.series.openingBalance === null) {
    if (state.status === 'loading' || (hideUnavailable && state.status !== 'error')) return null
    const label = t(state.status === 'error' ? 'accountsOverview.sectionUnavailable' : 'accountForecast.unavailable')
    return <Text testID="account-forecast" tone="muted" variant="meta">{label}</Text>
  }
  const { currency, lowPoint } = state.series
  return (
    <View style={styles.line} testID="account-forecast">
      <Text tone="muted" variant="meta">{t('accountForecast.lowPoint', { days })}</Text>
      <Amount currency={currency} locale={locale} size="amount" value={lowPoint.balance} />
      <Text tone="muted" variant="meta">{formatTransactionDate(`${lowPoint.date}T00:00:00.000Z`, locale)}</Text>
    </View>
  )
}

const UPCOMING = 3

/**
 * The payments still to come on the account: its installments and what recurs. Projections, so no
 * total counts them, and the note says so. Nothing while there are none.
 */
export function ForecastUpcoming({ locale, state }: { locale: string; state: AccountForecastState }) {
  const { t } = useTranslation()
  if (state.status !== 'loaded') return null
  const installments = state.series.projectedInstallments ?? []
  const { projected } = state.series
  if (installments.length === 0 && projected.length === 0) return null
  const day = (date: string) => <DateBlock date={transactionDisplayDate(`${date}T00:00:00.000Z`)} />
  return (
    <>
      {installments.length > 0 ? (
        <Section title={t('accountForecast.nextInstallments')} variant="open">
          <List>
            {installments.slice(0, UPCOMING).map((item, index) => (
              <ListRow
                key={`${item.installmentPlanKey}-${item.installmentNumber}`}
                badge={<InstallmentBadge installment={item} testID={`forecast-installment-${item.installmentPlanKey}-${item.installmentNumber}`} />}
                figure={<Amount currency={item.currency} locale={locale} size="amount" value={-item.amount} />}
                leading={day(item.date)}
                separated={index > 0}
                title={item.name}
              />
            ))}
          </List>
          {projected.length === 0 ? <Text tone="muted" variant="label">{t('accountForecast.notCounted')}</Text> : null}
        </Section>
      ) : null}
      {projected.length > 0 ? (
        <Section title={t('accountForecast.next')} variant="open">
          <List>
            {projected.slice(0, UPCOMING).map((item, index) => (
              <ListRow
                key={`${item.seriesKey}-${item.date}-${index}`}
                figure={<Amount currency={item.currency} locale={locale} size="amount" value={-item.amount} />}
                leading={day(item.date)}
                separated={index > 0}
                title={item.name}
              />
            ))}
          </List>
          <Text tone="muted" variant="label">{t('accountForecast.notCounted')}</Text>
        </Section>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: themeTokens.spacing[2] },
})
