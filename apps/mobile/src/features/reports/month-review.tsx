import { type MonthReview, monthReviewKey } from '@wondermoney/shared/month-review'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Section } from '@/components/ui/section'
import { useHousehold } from '@/features/household/use-household'
import { useProfileDemoFlag } from '@/features/navigation/demo-banner'
import { useTimedDismissal } from '@/features/net-worth/use-timed-dismissal'
import { getBetterAuthStoragePrefix } from '@/lib/auth/cookie-prefix'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'

type Props = { review: MonthReview; onOpen: () => void }

export function MonthlyReview({ review, onOpen }: Props) {
  const { hidden } = usePrivacyMode()
  const server = useServerSwitch()?.apiBaseUrl
  const demo = useProfileDemoFlag()
  const household = useHousehold()
  const key = monthReviewKey(household.data, review.period)
  if (hidden || demo !== false || !server || !key || !household.isSuccess || household.isFetching) return null
  const scope = `${key}.${getBetterAuthStoragePrefix(server)}`
  return <ReviewContent key={scope} review={review} scope={scope} onOpen={onOpen} />
}

function ReviewContent({ review, scope, onOpen }: Props & { scope: string }) {
  const { t, i18n } = useTranslation()
  const { dismissed, loaded, dismiss } = useTimedDismissal(scope, Number.MAX_SAFE_INTEGER)
  if (!loaded || dismissed) return null
  const locale = i18n.resolvedLanguage ?? i18n.language
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' })
  return (
    <Section
      variant="ruled"
      title={t('reports.monthReview.title', { month: month.format(review.from) })}
      action={<IconButton icon="x" testID="dismiss-monthly-review" accessibilityLabel={t('reports.monthReview.dismiss')} onPress={dismiss} />}
    >
      <View style={styles.row}>
        <LeadStats note={review.change ? t(`reports.monthReview.${review.change}`, { month: month.format(review.prior) }) : undefined}>
          <LeadStat label={t('reports.cashflow.income')} value={review.income} currency={review.currency} locale={locale} />
          <LeadStat label={t('reports.cashflow.expenses')} value={review.expenses} currency={review.currency} locale={locale} />
        </LeadStats>
        <Button variant="link" label={t('reports.monthReview.open')} onPress={onOpen} />
      </View>
    </Section>
  )
}

const styles = StyleSheet.create({
  row: { gap: themeTokens.spacing[2] },
})
