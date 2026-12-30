import type { ReturnVisit, WeeklyReview } from '@wondermoney/shared/return-visit'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppState, type LayoutChangeEvent, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { useProfile } from '@/features/self/use-self-resource'
import { useTransactionReviewSummary } from '@/features/transactions/use-transaction-review-summary'
import { themeTokens } from '@/theme/tokens'

/** Only a fresh inbox can displace the ordinary row, including after a long background stay. */
export function ReturnReview({ visit, blocked, ready, weekly, promoted, onNavigate, role, inView, onLayout }: {
  role?: string | null
  inView?: boolean
  onLayout?: (event: LayoutChangeEvent) => void
  weekly?: WeeklyReview
  promoted: boolean
  visit: ReturnVisit
  blocked: boolean
  ready: boolean
  onNavigate: (href: string) => void
}) {
  const { t } = useTranslation()
  const profile = useProfile({ refresh: true })
  const summary = useTransactionReviewSummary(!blocked, { refresh: true })
  const settled = ready && !profile.isFetching && profile.isSuccess && profile.isFetchedAfterMount &&
    summary.isFetchedAfterMount && !summary.isFetching
  const count = summary.data?.count ?? 0
  const eligible = !blocked && settled && summary.isSuccess && Number.isSafeInteger(count) && count > 0
  useEffect(() => {
    if (eligible) {
      if (weekly) visit.claimWeekly()
      else visit.show()
    } else if (blocked || settled || promoted) visit.stop()
  }, [visit, eligible, blocked, settled, weekly, promoted])
  const [measured, setMeasured] = useState(false)
  useEffect(() => {
    if (eligible && promoted && weekly === 'shown' && measured && inView && AppState.currentState === 'active') visit.showWeekly()
  }, [eligible, promoted, weekly, measured, inView, visit])
  if (!eligible || !promoted) return null
  const weeklyRole = () => AppState.currentState === 'active' ? role : null
  const card = (
    <Card style={styles.card}>
      <Text variant="body">{t(weekly ? 'home.latest.weekly' : 'home.latest.catchUp')}</Text>
      <View style={styles.actions}>
        <Button label={t('home.latest.reviewNow')} onPress={() => {
          visit.stop('clicked', weeklyRole())
          onNavigate('/accounts/transactions?filter=unreviewed')
        }} variant="secondary" />
        <Button label={t('home.latest.notNow')} onPress={() => visit.stop('dismissed', weeklyRole())} variant="ghost" />
      </View>
    </Card>
  )
  return weekly ? (
    <View onLayout={event => {
      onLayout?.(event)
      setMeasured(true)
    }}>{card}</View>
  ) : card
}

const styles = StyleSheet.create({
  card: { gap: themeTokens.spacing[3] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
