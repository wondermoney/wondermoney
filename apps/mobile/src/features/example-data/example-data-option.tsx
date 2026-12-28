import { type Href, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { themeTokens } from '@/theme/tokens'

import { type ExampleVisitSource, startExampleVisit } from './example-visit'
import { useHasAccounts } from './use-has-accounts'

export const EXAMPLE_PATH = '/example' as Href

/**
 * "Look around with example data" (web's `ExampleDataOption`): the quiet way on for someone not
 * ready to add an account, below the real ways in. Nothing on a server without a demo household or
 * older than it, and nothing once the household has an account. Pressing it is the only thing that
 * opens the example.
 */
export function ExampleDataOption({ source }: { source: ExampleVisitSource }) {
  const { t } = useTranslation()
  const router = useRouter()
  const available = useConfirmedFeature((features) => features.exampleData)
  const hasAccounts = useHasAccounts()
  if (!available || hasAccounts !== false) return null
  return (
    <View style={styles.option} testID="example-data-option">
      <Button
        accessibilityHint={t('exampleData.optionHint')}
        label={t('exampleData.option')}
        onPress={() => { if (startExampleVisit(source)) router.push(EXAMPLE_PATH) }}
        variant="link"
      />
      <Text tone="muted" variant="label">{t('exampleData.optionHint')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({ option: { alignItems: 'flex-start', paddingTop: themeTokens.spacing[1] } })
