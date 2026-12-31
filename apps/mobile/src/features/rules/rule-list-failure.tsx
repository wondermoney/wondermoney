import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

/** A list the rule editor chooses from could not be loaded. */
export function RuleListFailure({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <View style={styles.failed}>
      <Text accessibilityRole="alert" tone="muted" variant="meta">{t('common.unavailable')}</Text>
      <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />
    </View>
  )
}

const styles = StyleSheet.create({
  failed: { alignItems: 'flex-start', gap: themeTokens.spacing[2] },
})
