import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { type IconName } from '@/components/ui/icon'
import { Sheet } from '@/components/ui/sheet'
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

/**
 * Optional information available before registration and again before bank consent. A sheet over the
 * page that opened it: as a page of its own it redrew everything on the way in and on the way back.
 */
export function IntroSecurity({ onClose, visible }: { onClose: () => void; visible: boolean }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <Sheet
      closeLabel={t('common.close')}
      footer={<Button block label={t('auth.intro.security.done')} onPress={onClose} />}
      onClose={onClose}
      testID="intro-security"
      title={t('auth.intro.security.title')}
      visible={visible}
    >
      <Text tone="muted">{t('auth.intro.security.optional')}</Text>
      {points.map(([key, icon]) => (
        <View key={key} style={styles.row}>
          <IconTile color={palette.primary} icon={icon} />
          <View style={styles.copy}>
            <Text variant="bodyStrong">{t(`auth.intro.security.${key}Title`)}</Text>
            <Text tone="muted">{t(`auth.intro.security.${key}`)}</Text>
          </View>
        </View>
      ))}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: themeTokens.spacing[3] },
  copy: { flex: 1, gap: themeTokens.spacing[1] },
})
