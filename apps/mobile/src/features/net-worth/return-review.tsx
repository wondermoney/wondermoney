import type { ReturnVisit, WeeklyReview } from '@wondermoney/shared/return-visit'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { useProfile } from '@/features/self/use-self-resource'
import { useTransactionReviewSummary } from '@/features/transactions/use-transaction-review-summary'
import { themeTokens } from '@/theme/tokens'

/** Only a fresh inbox can displace the ordinary row, including after a long background stay. */
export function ReturnReview({ visit, blocked, ready, weekly, onNavigate }: {
  weekly?: WeeklyReview
  visit: ReturnVisit
  blocked: boolean
  ready: boolean
  onNavigate: (href: string) => void
}) {
  const { t } = useTranslation()
  const profile = useProfile({ refresh: !!weekly })
  const summary = useTransactionReviewSummary(!weekly || !blocked, { refresh: true })
  const settled = ready && !profile.isFetching && (!weekly || (profile.isSuccess && profile.isFetchedAfterMount)) &&
    summary.isFetchedAfterMount && !summary.isFetching
  const count = summary.data?.count ?? 0
  const eligible = !blocked && settled && summary.isSuccess && Number.isSafeInteger(count) && count > 0
  useEffect(() => {
    if (eligible) {
      if (weekly) visit.claimWeekly()
      else visit.show()
    } else if (blocked || settled || weekly === 'shown') visit.stop()
  }, [visit, eligible, blocked, settled, weekly])
  if (!eligible || weekly === 'pending') return null
  return (
    <Card style={styles.card}>
      <Text variant="body">{t(weekly ? 'home.latest.weekly' : 'home.latest.catchUp')}</Text>
      <View style={styles.actions}>
        <Button label={t('home.latest.reviewNow')} onPress={() => {
          visit.stop('clicked')
          onNavigate('/accounts/transactions?filter=unreviewed')
        }} variant="secondary" />
        <Button label={t('home.latest.notNow')} onPress={() => visit.stop('dismissed')} variant="ghost" />
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { gap: themeTokens.spacing[3] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
