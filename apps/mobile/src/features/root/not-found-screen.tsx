import { type Href, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { useFirstScreenReady } from './first-screen'

/**
 * A link that names no page of the app. It stands outside `(app)` and says nothing about an
 * account, so it needs no sign-in or unlock; Home goes through the guards and the app lock.
 */
export function NotFoundScreen() {
  const { t } = useTranslation()
  const router = useRouter()
  const palette = usePalette()
  useFirstScreenReady()
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.state}>
          <Text accessibilityRole="header" variant="title">{t('notFound.title')}</Text>
          <Text tone="muted" variant="body">{t('notFound.body')}</Text>
          <Button label={t('notFound.home')} onPress={() => router.replace('/' as Href)} />
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', padding: themeTokens.layout.screenPadding },
  state: { width: '100%', maxWidth: 360, alignSelf: 'center', alignItems: 'flex-start', gap: themeTokens.spacing[4] },
})
