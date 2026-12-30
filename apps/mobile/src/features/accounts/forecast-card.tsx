import type { Shortfall } from '@wondermoney/shared/account-shortfall'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { DateBlock } from '@/components/ui/date-block'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { Sheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { useInspection, type InspectionViewport } from '@/lib/telemetry/use-inspection'
import { themeTokens } from '@/theme/tokens'
import { InstallmentBadge } from '@/features/installments/installment-badge'

import type { AccountForecastDto } from './forecast-contract'

export type AccountForecastState =
  | { status: 'error' }
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { series: AccountForecastDto; shortfall?: Shortfall | null; status: 'loaded' }

/** The lowest the balance is expected to go, in one line under the balance and its line. */
export function ForecastLine({ days, hideUnavailable = false, locale, state, viewport }: { viewport?: InspectionViewport; days: number; hideUnavailable?: boolean; locale: string; state: AccountForecastState }) {
  const { t } = useTranslation()
  if (state.status !== 'loaded' || !state.series.lowPoint || state.series.openingBalance === null) {
    if (state.status === 'loading' || (hideUnavailable && state.status !== 'error')) return null
    const label = t(state.status === 'error' ? 'accountsOverview.sectionUnavailable' : 'accountForecast.unavailable')
    return <Text testID="account-forecast" tone="muted" variant="meta">{label}</Text>
  }
  const { currency, lowPoint } = state.series
  return (
    <>
      <View style={styles.line} testID="account-forecast">
        <Text tone="muted" variant="meta">{t('accountForecast.lowPoint', { days })}</Text>
        <Amount currency={currency} locale={locale} size="amount" value={lowPoint.balance} />
        <Text tone="muted" variant="meta">{formatTransactionDate(`${lowPoint.date}T00:00:00.000Z`, locale)}</Text>
      </View>
      {state.shortfall ? (
        <ForecastShortfall viewport={viewport} key={state.shortfall.revision} locale={locale} series={state.series} shortfall={state.shortfall} />
      ) : null}
    </>
  )
}

/** Dismissal belongs to this mounted account and forecast only. */
function ForecastShortfall({ viewport, locale, series, shortfall: { point, expiresAt } }: {
  locale: string
  series: AccountForecastDto
  shortfall: Shortfall
  viewport?: InspectionViewport
}) {
  const { t } = useTranslation()
  const { hidden } = usePrivacyMode()
  const [dismissed, setDismissed] = useState(false)
  const [open, setOpen] = useState(false)
  const [expired, setExpired] = useState<number>()
  useEffect(() => {
    const timer = setTimeout(() => setExpired(expiresAt), expiresAt - Date.now())
    return () => clearTimeout(timer)
  }, [expiresAt])
  const visible = !hidden && !dismissed && expired !== expiresAt
  const { offer, request, onShow, close, dismiss: trackDismissal } = useInspection('forecast_shortfall', viewport, visible, expiresAt)
  if (!visible) return null

  const date = formatTransactionDate(point.date, locale)
  return (
    <View style={styles.warning}>
      <View style={styles.line}>
        <Text tone="warning" variant="metaStrong">{t('accountForecast.shortfall', { date })}</Text>
        <Amount currency={series.currency} locale={locale} value={point.balance} />
      </View>
      <Text tone="muted" variant="meta">{t('accountForecast.estimate')}</Text>
      <View ref={offer} style={styles.actions}>
        <Button label={t('accountForecast.review')} onPress={() => { request(); setOpen(true) }} variant="link" />
        <Button label={t('accountForecast.dismiss')} onPress={() => { trackDismissal(); setDismissed(true) }} variant="ghost" />
      </View>
      <Sheet closeLabel={t('common.close')} onShow={onShow} onClose={() => { close(); setOpen(false) }} title={t('accountForecast.through', { date })} visible={open}>
        <ForecastUpcoming locale={locale} state={{ status: 'loaded', series }} through={point.date} />
      </Sheet>
    </View>
  )
}

const UPCOMING = 3

/**
 * The payments still to come on the account: its installments and what recurs. Projections, so no
 * total counts them, and the note says so. Nothing while there are none.
 */
export function ForecastUpcoming({ locale, state, through }: { locale: string; state: AccountForecastState; through?: string }) {
  const { t } = useTranslation()
  if (state.status !== 'loaded') return null
  const shown = <T extends { date: string }>(items: T[]) =>
    through ? items.filter(item => item.date <= through) : items.slice(0, UPCOMING)
  const installments = shown(state.series.projectedInstallments ?? [])
  const projected = shown(state.series.projected)
  if (installments.length === 0 && projected.length === 0) return null
  const day = (date: string) => <DateBlock date={transactionDisplayDate(`${date}T00:00:00.000Z`)} />
  return (
    <>
      {installments.length > 0 ? (
        <Section title={t('accountForecast.nextInstallments')} variant="open">
          <List>
            {installments.map((item, index) => (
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
            {projected.map((item, index) => (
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
  warning: { gap: themeTokens.spacing[1] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[2] },
  line: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: themeTokens.spacing[2] },
})
