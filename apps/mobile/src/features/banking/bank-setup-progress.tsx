import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { ENABLE_BANKING_SETUP_STEPS } from './enable-banking-setup-view-model'

/** Which setup this is and how far along: the bank list that follows the key steps is the last one. */
export function BankSetupProgress({ number }: { number: number }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.progress}>
      <View style={styles.words}>
        <Text tone="muted" variant="label">{t('banking.keySetup.heading')}</Text>
        <Text tone="muted" variant="label">{t('banking.keySetup.stepOf', { number, total: ENABLE_BANKING_SETUP_STEPS.length })}</Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.bar}>
        {ENABLE_BANKING_SETUP_STEPS.map((step, index) => (
          <View key={step} style={[styles.segment, { backgroundColor: index < number ? palette.primary : palette.muted }]} />
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  progress: { gap: themeTokens.spacing[2] },
  words: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: themeTokens.spacing[1] },
  bar: { flexDirection: 'row', gap: themeTokens.spacing[1] },
  segment: { flex: 1, height: 4, borderRadius: themeTokens.radius.sm },
})
