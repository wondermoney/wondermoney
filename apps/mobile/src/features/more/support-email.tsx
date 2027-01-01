import * as Clipboard from 'expo-clipboard'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View, type TextInstance } from 'react-native'

import { Button } from '@/components/ui/button'
import { useMessageInView } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import { SUPPORT_EMAIL } from './link-policy'

/** The support address as text and a copy action, for when no mail app opens. */
export function SupportEmail() {
  const { t } = useTranslation()
  const [copy, setCopy] = useState<'copied' | 'failed' | 'idle'>('idle')
  const answer = copy === 'idle' ? null : t(copy === 'copied' ? 'more.supportEmail.copied' : 'more.supportEmail.copyFailed')
  const answerRef = useMessageInView<TextInstance>(answer)

  const copyAddress = async () => {
    try {
      await Clipboard.setStringAsync(SUPPORT_EMAIL)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <View style={styles.root}>
      <Text selectable variant="meta">{t('more.supportEmail.address', { address: SUPPORT_EMAIL })}</Text>
      <Button
        icon={copy === 'copied' ? 'check' : 'copy'}
        label={t('more.supportEmail.copy')}
        onPress={() => void copyAddress()}
        size="sm"
        variant="outline"
      />
      {answer ? (
        <Text accessibilityLiveRegion="polite" ref={answerRef} tone={copy === 'copied' ? 'muted' : 'destructive'} variant="meta">
          {answer}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { alignItems: 'flex-start', gap: themeTokens.spacing[3] },
})
