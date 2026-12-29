import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

/** The scrolling part of one example screen, inside the frame. */
export function ExamplePage({ children }: { children: ReactNode }) {
  return <ScrollView contentContainerStyle={examplePageStyles.content}><View style={examplePageStyles.page}>{children}</View></ScrollView>
}

/** A part of the example that did not load: the app's usual words, and only a second try. */
export function ExampleError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <Card density="standalone">
      <View accessibilityLiveRegion="polite" accessibilityRole="alert">
        <Text variant="subheading">{t('home.errorTitle')}</Text>
      </View>
      <View style={examplePageStyles.start}><Button icon="refresh-cw" label={t('home.tryAgain')} onPress={onRetry} variant="outline" /></View>
    </Card>
  )
}

/** The first hours of a month can have no budget yet. It says so, and asks for nothing. */
export function ExampleNoBudget() {
  const { t } = useTranslation()
  return <Text testID="example-no-budget" tone="muted" variant="meta">{t('home.month.emptyTitle')}</Text>
}

export const examplePageStyles = StyleSheet.create({
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingTop: themeTokens.spacing[6], paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  start: { alignItems: 'flex-start' },
})
