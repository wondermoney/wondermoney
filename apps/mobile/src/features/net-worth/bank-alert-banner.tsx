import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import type { BankAlertDto } from '@/features/banking/bank-alerts-contract'
import type { BankAlertBannerModel } from '@/features/banking/bank-alerts-view-model'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'

import { formatShortDate } from './home-model'

/** The bank connections screen, which offers Reconnect per bank. */
export const BANK_CONNECTIONS_HREF = '/more/banking'

/** The day an access ended, with its year when it was not this one: the banner can stay for long. */
function formatEndDate(date: Date, locale: string): string {
  return date.getFullYear() === new Date().getFullYear()
    ? formatShortDate(date, locale)
    : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date)
}

/** The headline for one alert: the bank, then what happened to its access. */
export function bankAlertHeadline(alert: BankAlertDto, t: TFunction, locale: string): string {
  const bank = alert.institutionName?.trim() || t('home.bankAlerts.unnamedBank')
  switch (alert.kind) {
    case 'consent_expiring':
      return alert.daysUntilExpiry === null
        ? t('home.bankAlerts.expiringSoon', { bank })
        : t('home.bankAlerts.expiring', { bank, count: alert.daysUntilExpiry })
    case 'consent_revoked':
      return t('home.bankAlerts.revoked', { bank })
    case 'access_ended': {
      const ended = alert.expiresAt ? new Date(alert.expiresAt) : null
      return ended && !Number.isNaN(ended.getTime())
        ? t('home.bankAlerts.ended', { bank, date: formatEndDate(ended, locale) })
        : t('home.bankAlerts.endedUnknownDate', { bank })
    }
    case 'sync_failing': {
      const since = alert.failingSince ? new Date(alert.failingSince) : null
      return since && !Number.isNaN(since.getTime())
        ? t('home.bankAlerts.failing', { bank, date: formatShortDate(since, locale) })
        : t('home.bankAlerts.failingUnknownDate', { bank })
    }
  }
}

/**
 * One compact banner for every bank alert not yet dismissed: the most urgent
 * alert's headline and fix, "and N more" when there are others, a Reconnect
 * that opens the bank connections screen (labelled for viewing them when the
 * fix is at Enable Banking), and a dismiss for all of them.
 */
export function BankAlertBanner({ model, locale, onNavigate, onDismiss }: {
  model: BankAlertBannerModel
  locale: string
  onNavigate: (href: string) => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  useTrackNudgeShown('bank_alert_banner')
  // Enable Banking refuses the application: a reconnect cannot help, so the hint says where the fix
  // is and the button opens the connections screen, whose sync history says the same.
  const atProvider = model.primary.kind === 'sync_failing' && model.primary.action === 'fix-provider-application'
  const bankNotResponding = model.primary.kind === 'sync_failing' && model.primary.reason === 'bank-not-responding'
  const hintKey = atProvider
    ? 'sync_failing_at_provider'
    : bankNotResponding ? 'bank_not_responding' : model.primary.kind
  const hint = t(`home.bankAlerts.hint.${hintKey}`)
  const more = model.moreCount > 0 ? t('home.bankAlerts.more', { count: model.moreCount }) : null
  return (
    <Notice
      action={(
        <View style={styles.actions}>
          <Button
            label={t(atProvider ? 'home.bankAlerts.viewConnections' : 'home.bankAlerts.reconnect')}
            onPress={() => {
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'bank_alert_banner' })
              onNavigate(BANK_CONNECTIONS_HREF)
            }}
            size="sm"
            variant="outline"
          />
          <Button
            label={t('home.bankAlerts.dismiss')}
            onPress={() => {
              captureAnalyticsEvent('in_app_nudge_interacted', { action: 'dismissed', nudge: 'bank_alert_banner' })
              onDismiss()
            }}
            size="sm"
            variant="ghost"
          />
        </View>
      )}
      message={more ? `${hint} ${more}` : hint}
      testID="home-bank-alert"
      title={bankAlertHeadline(model.primary, t, locale)}
      tone="warning"
    />
  )
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
