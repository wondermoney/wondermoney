import { hasReviewableExpense, recurringReviewScope } from '@wondermoney/shared/recurring-review'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { useAccounts } from '@/features/accounts/use-accounts'
import { useHousehold } from '@/features/household/use-household'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { useRecurringItems } from '@/features/recurring/use-recurring-items'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'

const DISMISS_MS = 14 * 24 * 60 * 60 * 1000

export function RecurringReviewLink() {
  const { hidden } = usePrivacyMode()
  const demo = useProfileDemoFlag()
  const { runtime } = useProductRuntime()
  const household = useHousehold()
  const scope = recurringReviewScope(household.data)
  if (hidden || demo !== false || !runtime || !scope || household.isError || household.isFetching) return null
  const key = `${scope}.${runtime.principalId}`
  return <ReviewOffer key={key} scope={key} />
}

function ReviewOffer({ scope }: { scope: string }) {
  const { loaded, dismissed, dismiss } = useTimedDismissal(scope, DISMISS_MS)
  return loaded && !dismissed ? <ReviewAction dismiss={dismiss} /> : null
}

function ReviewAction({ dismiss }: { dismiss: () => void }) {
  const { t } = useTranslation()
  const router = useRouter()
  const accounts = useAccounts()
  const items = useRecurringItems({ refreshOnMount: true })
  const visible = !accounts.isError && !accounts.isFetching
    && !items.isError && !items.isFetching && items.isFetchedAfterMount
    && hasReviewableExpense(items.data?.items ?? [], accounts.data?.accounts ?? [])
  useTrackNudgeShown('recurring_review', visible)
  if (!visible) return null

  return (
    <View style={styles.row}>
      <Button
        label={t('recurring.reviewActionLabel')}
        variant="link"
        style={styles.link}
        onPress={() => {
          captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'recurring_review', action: 'clicked' })
          router.push({ pathname: '/accounts/recurring', params: { review: 'budget' } })
        }}
      />
      <IconButton
        icon="x"
        accessibilityLabel={t('home.setup.hideForNow')}
        onPress={() => {
          dismiss()
          captureAnalyticsEvent('in_app_nudge_interacted', { nudge: 'recurring_review', action: 'dismissed' })
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  link: { flexShrink: 1 },
})
