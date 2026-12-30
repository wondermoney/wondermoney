import { Redirect, useLocalSearchParams, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { pageColumn } from '@/components/ui/content-column'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { WeeklySummary } from '@/features/net-worth/weekly-summary'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

export default function WeeklyReviewLink() {
  const { ref } = useLocalSearchParams<{ ref: string }>()
  const router = useRouter()
  const { t } = useTranslation()
  const palette = usePalette()
  if (typeof ref !== 'string' || !/^[a-f0-9]{64}$/.test(ref)) return <Redirect href="/" />
  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={[styles.safe, { backgroundColor: palette.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          <BackControl
            destination={t('navigation.home')}
            fallback="/"
            label={t('navigation.home')}
            onPress={() => router.replace('/')}
          />
          <WeeklySummary key={ref} linkedRef={ref} />
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: themeTokens.layout.screenPadding },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
})
