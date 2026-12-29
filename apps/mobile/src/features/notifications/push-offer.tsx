import { type Href, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/notice'
import { Text } from '@/components/ui/text'
import { SETTINGS_HREF } from '@/features/more/settings-ui'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { PushCategory } from './push-contract'
import { usePushOffer } from './use-push-offer'

const FAILURE_KEY = {
  denied: 'notifications.push.denied',
  error: 'notifications.push.saveError',
  unavailable: 'notifications.push.unavailable',
} as const

export function PushOffer({ category, contextKey, confirmation }: { category: PushCategory; contextKey?: string; confirmation?: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const router = useRouter()
  const offer = usePushOffer(category, contextKey)
  if (!offer) return confirmation ? <Notice message={confirmation} /> : null

  const { phase } = offer
  const enabled = phase === 'enabled'
  const saving = phase === 'saving'
  const failure = phase === 'denied' || phase === 'error' || phase === 'unavailable' ? phase : null

  return (
    <View accessibilityLiveRegion="polite" style={[styles.card, { borderColor: palette.border }]} testID="push-offer">
      {confirmation ? <Text variant="meta">{confirmation}</Text> : null}
      <Text accessibilityRole="header" variant="metaStrong">
        {t(enabled ? `notifications.push.${category}.enabledTitle` : `notifications.push.${category}.offerTitle`)}
      </Text>
      <Text tone="muted" variant="meta">
        {t(enabled ? 'notifications.push.offer.enabledMessage' : `notifications.push.${category}.description`)}
      </Text>
      {!enabled ? <Text tone="muted" variant="label">{t('notifications.push.offer.privacy')}</Text> : null}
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
