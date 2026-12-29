import { type Href, useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { SETTINGS_HREF } from '@/features/more/settings-ui'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { useBankAlertsPushOffer } from './use-bank-alerts-push-offer'

const FAILURE_KEY = {
  denied: 'notifications.push.denied',
  error: 'notifications.push.saveError',
  unavailable: 'notifications.push.unavailable',
} as const

/** Offers bank connection alerts as push once, where a new bank connection lands. Renders nothing otherwise. */
export function BankAlertsPushOffer() {
  const { t } = useTranslation()
  const palette = usePalette()
  const router = useRouter()
  const offer = useBankAlertsPushOffer()
  const shownRef = useRef(false)
  useEffect(() => {
    if (!offer || shownRef.current) return
    shownRef.current = true
    captureAnalyticsEvent('push_offer_shown', { category: 'bankSyncAlerts' })
  }, [offer])
  if (!offer) return null

  const { phase } = offer
  const enabled = phase === 'enabled'
  const saving = phase === 'saving'
  const failure = phase === 'denied' || phase === 'error' || phase === 'unavailable' ? phase : null

  return (
    <View accessibilityLiveRegion="polite" style={[styles.card, { borderColor: palette.border }]} testID="bank-alerts-push-offer">
      <Text accessibilityRole="header" variant="metaStrong">
        {t(enabled ? 'notifications.push.offer.enabledTitle' : 'notifications.push.offer.title')}
      </Text>
      <Text tone="muted" variant="meta">
        {t(enabled ? 'notifications.push.offer.enabledMessage' : 'notifications.push.offer.message')}
      </Text>
      {failure ? (
        <Text accessibilityRole="alert" tone={failure === 'error' ? 'destructive' : 'default'} variant="meta">{t(FAILURE_KEY[failure])}</Text>
      ) : null}
      {enabled ? null : (
        <View style={styles.actions}>
          <Button label={t('notifications.push.offer.turnOn')} loading={saving} onPress={() => void offer.turnOn()} variant="outline" />
          <Button disabled={saving} label={t('notifications.push.offer.notNow')} onPress={offer.dismiss} variant="ghost" />
        </View>
      )}
      <Button
        label={t('notifications.push.offer.settings')}
        onPress={() => router.push(SETTINGS_HREF.notifications as Href)}
        style={styles.link}
        variant="link"
      />
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  link: { alignSelf: 'flex-start' },
})
