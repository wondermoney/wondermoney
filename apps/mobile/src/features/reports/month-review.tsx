import { type MonthReview, monthReviewKey, monthReviewScope, monthReviewVisit, type MonthlyResult } from '@wondermoney/shared/month-review'
import { useIsFocused } from 'expo-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, StyleSheet, View } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Section } from '@/components/ui/section'
import { useHousehold } from '@/features/household/use-household'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import type { useCardViewport } from '@/features/net-worth/use-first-account-choices'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { getBetterAuthStoragePrefix } from '@/lib/auth/cookie-prefix'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

import type { ReportFilters } from './reports-contract'

type Viewport = ReturnType<typeof useCardViewport>
type Props = {
  review: MonthReview | null
  onOpen: (review: MonthReview) => void
  filters: ReportFilters
  result: MonthlyResult
  viewport: Viewport
}

export function MonthlyReview({ review, onOpen, result, filters, viewport }: Props) {
  const { hidden } = usePrivacyMode()
  const server = useServerSwitch()?.apiBaseUrl
  const demo = useProfileDemoFlag()
  const household = useHousehold()
  const focused = useIsFocused()
  const [active, setActive] = useState(AppState.currentState === 'active')
  const [visit] = useState(() => monthReviewVisit(action =>
    captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'monthly_review', action })))
  const membership = monthReviewScope(household.data)
  const access = active && focused && !hidden && demo === false && server && membership && household.isSuccess && !household.isFetching
    ? membership + '.' + getBetterAuthStoragePrefix(server) : null
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') visit.leave()
      setActive(state === 'active')
    })
    return () => subscription.remove()
  }, [visit])
  useEffect(() => {
    visit.observe(AppState.currentState === 'active' ? access : null, filters, result, viewport.containerTopVisible)
  }, [visit, access, filters, result, viewport.containerTopVisible])
  if (!review) return null
  const key = monthReviewKey(household.data, review.period)
  if (hidden || demo !== false || !server || !key || !household.isSuccess || household.isFetching) return null
  const scope = `${key}.${getBetterAuthStoragePrefix(server)}`
  return <ReviewContent key={scope} review={review} scope={scope} viewport={viewport}
    show={() => { if (access && AppState.currentState === 'active') visit.show(access, review) }}
    select={action => {
      if (access && AppState.currentState === 'active') visit.select(action, access, review, filters)
      if (action === 'clicked') onOpen(review)
    }}
  />
}

function ReviewContent({ review, scope, viewport, show, select }: {
  scope: string
  review: MonthReview
  viewport: Viewport
  show: () => void
  select: (action: 'clicked' | 'dismissed') => void
}) {
  const { t, i18n } = useTranslation()
  const { dismissed, loaded, dismiss } = useTimedDismissal(scope, Number.MAX_SAFE_INTEGER)
  const [measured, setMeasured] = useState(false)
  useEffect(() => {
    if (loaded && !dismissed && measured && viewport.inView) show()
  }, [loaded, dismissed, measured, viewport.inView, show])
  if (!loaded || dismissed) return null
  const locale = i18n.resolvedLanguage ?? i18n.language
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
  return (
    <View onLayout={event => {
      viewport.onCardLayout(event)
      setMeasured(true)
    }}>
      <Section
        variant="ruled"
        title={t('reports.monthReview.title', { month: month.format(review.from) })}
        action={<IconButton icon="x" testID="dismiss-monthly-review" accessibilityLabel={t('reports.monthReview.dismiss')} onPress={() => { select('dismissed'); dismiss() }} />}
      >
        <View style={styles.row}>
          <LeadStats note={review.change ? t(`reports.monthReview.${review.change}`, { month: month.format(review.prior) }) : undefined}>
            <LeadStat label={t('reports.cashflow.income')} value={review.income} currency={review.currency} locale={locale} />
            <LeadStat label={t('reports.cashflow.expenses')} value={review.expenses} currency={review.currency} locale={locale} />
          </LeadStats>
          <Button variant="link" label={t('reports.monthReview.open')} onPress={() => select('clicked')} />
        </View>
      </Section>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { gap: themeTokens.spacing[2] },
})
