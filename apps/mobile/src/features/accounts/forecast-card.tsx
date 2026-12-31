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
  /** `stale`: the last refresh failed, so the payments stay and the figures and the chart's projection don't. */
  | { series: AccountForecastDto; shortfall?: Shortfall | null; stale?: boolean; status: 'loaded' }

/**
 * The forecast the balance chart draws: the very one the low point and the warning under it read,
 * or none where they have no figure to give.
 */
export function drawnForecast(state: AccountForecastState | undefined): AccountForecastDto | null {
  if (state?.status !== 'loaded' || state.stale || !state.series.lowPoint || state.series.openingBalance == null) return null
  return state.series
}

/** The lowest the balance is expected to go, in one line under the balance and its line. */
export function ForecastLine({ days, hideUnavailable = false, locale, state, viewport }: { viewport?: InspectionViewport; days: number; hideUnavailable?: boolean; locale: string; state: AccountForecastState }) {
  const { t } = useTranslation()
  const series = drawnForecast(state)
  if (state.status !== 'loaded' || !series?.lowPoint) {
    const failed = state.status === 'error' || (state.status === 'loaded' && state.stale)
    if (state.status === 'loading' || (hideUnavailable && !failed)) return null
    const label = t(failed ? 'accountsOverview.sectionUnavailable' : 'accountForecast.unavailable')
    return <Text testID="account-forecast" tone="muted" variant="meta">{label}</Text>
  }
  const { currency, lowPoint } = series
  return (
    <>
      <View style={styles.line} testID="account-forecast">
        <Text tone="muted" variant="meta">{t('accountForecast.lowPoint', { days })}</Text>
        <Amount currency={currency} locale={locale} size="amount" value={lowPoint.balance} />
        <Text tone="muted" variant="meta">{formatTransactionDate(`${lowPoint.date}T00:00:00.000Z`, locale)}</Text>
      </View>
      {state.shortfall ? (
        <ForecastShortfall viewport={viewport} key={state.shortfall.revision} locale={locale} series={series} shortfall={state.shortfall} />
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
 *
 * The page shows the next three of each, and those of the day the balance is expected to fall below
 * zero, whatever their place: the forecast has no order within a day, so any of them can be the one.
 * The rest open in place. With `through`, the review behind the warning, it lists all up to that day.
 */
export function ForecastUpcoming({ locale, state, through }: { locale: string; state: AccountForecastState; through?: string }) {
  const { t } = useTranslation()
  const { hidden } = usePrivacyMode()
  if (state.status !== 'loaded') return null
  const listed = <T extends { date: string }>(items: readonly T[]) => (through ? items.filter((item) => item.date <= through) : items)
  const installments = listed(state.series.projectedInstallments ?? [])
  const projected = listed(state.series.projected)
  if (installments.length === 0 && projected.length === 0) return null
  // With amounts hidden there is no warning, and a payment out of its turn would hint at one.
  const crossing = hidden ? undefined : state.shortfall?.point.date
  const visible = <T extends { date: string }>(items: readonly T[]) => (
    through ? items : items.filter((item, index) => index < UPCOMING || item.date === crossing)
  )
  return (
    <>
      {installments.length > 0 ? (
        <UpcomingPayments
          items={installments}
          key="installments"
          locale={locale}
          note={projected.length === 0}
          rowKey={(item) => `${item.installmentPlanKey}-${item.installmentNumber}`}
          badge={(item) => <InstallmentBadge installment={item} testID={`forecast-installment-${item.installmentPlanKey}-${item.installmentNumber}`} />}
          title={t('accountForecast.nextInstallments')}
          visible={visible(installments)}
        />
      ) : null}
      {projected.length > 0 ? (
        <UpcomingPayments
          items={projected}
          key="payments"
          locale={locale}
          note
          rowKey={(item, index) => `${item.seriesKey}-${item.date}-${index}`}
          title={t('accountForecast.next')}
          visible={visible(projected)}
        />
      ) : null}
    </>
  )
}

type UpcomingPayment = { amount: number; currency: string; date: string; name: string }

function UpcomingPayments<Item extends UpcomingPayment>({ badge, items, locale, note, rowKey, title, visible }: {
  badge?: (item: Item) => React.ReactNode
  items: readonly Item[]
  locale: string
  note: boolean
  rowKey: (item: Item, index: number) => string
  title: string
  /** The ones shown until the rest are asked for. */
  visible: readonly Item[]
}) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const shown = all ? items : visible
  return (
    <Section title={title} variant="open">
      <List>
        {shown.map((item, index) => (
          <ListRow
            key={rowKey(item, items.indexOf(item))}
            badge={badge?.(item)}
            figure={<Amount currency={item.currency} locale={locale} size="amount" value={-item.amount} />}
            leading={<DateBlock date={transactionDisplayDate(`${item.date}T00:00:00.000Z`)} />}
            separated={index > 0}
            title={item.name}
          />
        ))}
      </List>
      {visible.length < items.length ? (
        <View style={styles.more}>
          <Button
            label={all ? t('accountForecast.showFewer') : t('accountForecast.showAll', { total: items.length })}
            onPress={() => setAll((current) => !current)}
            variant="link"
          />
        </View>
      ) : null}
      {note ? <Text tone="muted" variant="label">{t('accountForecast.notCounted')}</Text> : null}
    </Section>
  )
}

const styles = StyleSheet.create({
  warning: { gap: themeTokens.spacing[1] },
  more: { flexDirection: 'row' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[2] },
  line: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: themeTokens.spacing[2] },
})
