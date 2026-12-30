import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { pageColumn } from '@/components/ui/content-column'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { BankSetupNavigation } from './bank-setup-navigation'

/**
 * While it is not known yet whether the person sets up a key first or goes straight to the bank
 * list: the way back and a placeholder that belongs to either, so neither page is drawn and then
 * swapped for the other.
 */
export function BankSetupLoading({ onBack, onboardingVersion }: { onBack: () => void; onboardingVersion?: number | null }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <View style={styles.page}>
        <BankSetupNavigation onBack={onBack} onboardingVersion={onboardingVersion} />
        <View accessible accessibilityLabel={t('common.loading')} accessibilityRole="progressbar" style={styles.placeholder} testID="bank-setup-loading">
          {(['45%', '90%', '70%'] as const).map((width) => (
            <View key={width} style={[styles.line, { width, backgroundColor: palette.muted }]} />
          ))}
        </View>
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  page: { ...pageColumn, gap: themeTokens.layout.blockGap, padding: themeTokens.layout.screenPadding },
  placeholder: { gap: themeTokens.spacing[3] },
  line: { height: 20, borderRadius: themeTokens.radius.sm },
})
