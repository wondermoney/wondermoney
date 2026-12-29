import * as Linking from 'expo-linking'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useSupportEmail } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'
import { themeTokens } from '@/theme/tokens'

/** Only a localized format label is passed to the mail app. The person writes and sends the message. */
export function ImportGuidance({ format, pdfOnWeb }: { format: 'broker' | 'statement' | 'pdf'; pdfOnWeb?: boolean }) {
  const { t } = useTranslation()
  const support = useSupportEmail()
  const [unavailable, setUnavailable] = useState(false)
  useTrackNudgeShown('import_guidance')

  const ask = async () => {
    if (!support) return
    captureAnalyticsEvent('in_app_nudge_interacted', { action: 'clicked', nudge: 'import_guidance' })
    const subject = t('importRecovery.subject', { format: t(`importRecovery.${format}`) })
    setUnavailable(false)
    try {
      await Linking.openURL(`mailto:${support}?subject=${encodeURIComponent(subject)}`)
    } catch {
      setUnavailable(true)
    }
  }

  return (
    <View style={{ gap: themeTokens.spacing[2] }}>
      <Text variant="meta" tone="muted">{t(format === 'broker' ? 'importRecovery.tradesGuide' : 'importRecovery.bankGuide')}</Text>
      {pdfOnWeb && format === 'statement' ? <Text variant="meta" tone="muted">{t('importRecovery.pdfWeb')}</Text> : null}
      {support ? <Button variant="link" label={t('importRecovery.feedback')} onPress={ask} /> : null}
      {unavailable ? <Text accessibilityRole="alert" variant="meta">{t('importRecovery.mailError')}</Text> : null}
    </View>
  )
}
