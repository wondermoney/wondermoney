import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { useFieldBlurred } from '@/components/ui/field-focus'
import { Modal } from '@/components/ui/modal'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { usePairing } from './use-pairing'

type Props = Readonly<{
  pairing: Pick<ReturnType<typeof usePairing>, 'cancel' | 'confirm' | 'pending'>
}>

/**
 * The gate between a pairing code and a signed-in session.
 *
 * A code that arrived as a deep link or from the camera names a server, and confirming makes
 * this phone sign in to it, so the sheet shows that server's whole origin and nothing happens
 * until someone has read it. Dismissing it (Cancel, or Android's back gesture) drops the code,
 * which the web shows a new one for.
 */
export function PairingConfirm({ pairing }: Props) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { pending } = pairing
  const shown = useFieldBlurred(pending !== null)

  if (!pending) return null

  return (
    <Modal animationType="slide" onRequestClose={pairing.cancel} visible={shown}>
      <View style={[styles.container, { backgroundColor: palette.background }]}>
        <Text accessibilityRole="header" variant="section">{t('auth.pairing.confirmTitle')}</Text>
        <View style={[styles.origin, { borderColor: palette.border }]}>
          <Text selectable variant="amount">{pending.server}</Text>
        </View>
        <Text tone="muted" variant="meta">{t('auth.pairing.confirmBody')}</Text>
        <View style={styles.spacer} />
        <View style={styles.actions}>
          <Button block label={t('auth.pairing.confirm')} onPress={() => { void pairing.confirm() }} />
          <Button label={t('auth.pairing.cancel')} onPress={pairing.cancel} variant="ghost" />
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  actions: { gap: themeTokens.spacing[2] },
  container: { flex: 1, gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding },
  origin: { borderRadius: themeTokens.radius.lg, borderWidth: 1, padding: themeTokens.spacing[4] },
  spacer: { flex: 1 },
})
