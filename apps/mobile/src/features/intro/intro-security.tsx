import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { type IconName } from '@/components/ui/icon'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { IconTile } from '@/features/onboarding/goal-options'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

const points = [
  ['readOnly', 'shield-check'],
  ['bankLogin', 'lock'],
  ['encryption', 'link'],
  ['disconnect', 'landmark'],
] as const satisfies readonly (readonly [string, IconName])[]

/** Optional information available before registration and again before bank consent. */
export function IntroSecurity({ onClose, focused = true }: { onClose: () => void; focused?: boolean }) {
  const { t } = useTranslation()
  const palette = usePalette()

  useEffect(() => {
    if (!focused) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose()
      return true
    })
    return () => subscription.remove()
  }, [focused, onClose])

  return (
    <SafeAreaView style={[styles.page, { backgroundColor: palette.background }]}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Button icon="arrow-left" label={t('auth.intro.back')} onPress={onClose} size="icon" variant="ghost" />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.lead}>
          <Text accessibilityRole="header" variant="welcome">{t('auth.intro.security.title')}</Text>
          <Text tone="muted">{t('auth.intro.security.optional')}</Text>
        </View>
        {points.map(([key, icon], index) => (
          <View key={key} style={[styles.row, index > 0 && styles.rule, { borderTopColor: palette.border }]}>
            <IconTile color={palette.primary} icon={icon} />
            <View style={styles.copy}>
              <Text variant="bodyStrong">{t(`auth.intro.security.${key}Title`)}</Text>
              <Text tone="muted">{t(`auth.intro.security.${key}`)}</Text>
            </View>
          </View>
        ))}
        <Button block label={t('auth.intro.security.done')} onPress={onClose} style={styles.done} />
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: {
    minHeight: themeTokens.size.topBar,
    justifyContent: 'center',
    alignItems: 'flex-start',
    paddingHorizontal: themeTokens.spacing[1],
    borderBottomWidth: 1,
  },
  content: {
    ...paddedPageColumn,
    flexGrow: 1,
    padding: themeTokens.layout.screenPadding,
    gap: themeTokens.spacing[4],
  },
  lead: { gap: themeTokens.spacing[2], marginBottom: themeTokens.spacing[2] },
  row: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  copy: { flex: 1, gap: themeTokens.spacing[1] },
  rule: { borderTopWidth: 1, paddingTop: themeTokens.spacing[4] },
  done: { marginTop: 'auto' },
})
