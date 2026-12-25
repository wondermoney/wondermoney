import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { AuthLayout, AuthNotice } from './auth-form-styles'
import { PairingConfirm } from './pairing-confirm'
import { describePairing } from './pairing-notice'
import { ScanPairingQr } from './scan-pairing-qr'
import { ServerSwitcher } from './server-switcher'
import { usePairing } from './use-pairing'

/**
 * "Self-hosting? Connect your server" from sign-in (#799). Both ways of saying which server
 * the app talks to sit here, out of everyone else's way: typing its address, or scanning the
 * pairing code the web app shows in Settings → Security, which also signs this phone in.
 *
 * The start-up error shows it too, before any route is mounted, so it takes its way back as a prop.
 */
export function ConnectServerScreen({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const pairing = usePairing()
  const [scanning, setScanning] = useState(false)
  const notice = describePairing(pairing, t)

  return (
    <>
      <AuthLayout
        back={onBack ? { label: t('auth.intro.back'), onPress: onBack } : undefined}
        lead={<Text tone="muted" variant="meta">{t('auth.connectServer.description')}</Text>}
        notice={notice ? <AuthNotice message={notice.message} tone={notice.tone} /> : undefined}
        title={t('auth.connectServer.title')}
      >
        <ServerSwitcher open />
        <View style={[styles.card, { borderColor: palette.border }]}>
          <View style={styles.head}>
            <Icon color={palette.primary} name="qr-code" size={themeTokens.size.icon} />
            <Text variant="metaStrong">{t('auth.connectServer.pairTitle')}</Text>
          </View>
          <Text tone="muted" variant="meta">{t('auth.connectServer.pairDescription')}</Text>
          <Button
            block
            label={t('auth.connectServer.pairButton')}
            onPress={() => setScanning(true)}
            variant="outline"
          />
        </View>
      </AuthLayout>
      <ScanPairingQr
        onClose={() => setScanning(false)}
        onScanned={(payload) => {
          setScanning(false)
          pairing.request(payload)
        }}
        visible={scanning}
      />
      <PairingConfirm pairing={pairing} />
    </>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: themeTokens.radius.lg, padding: themeTokens.spacing[4], gap: themeTokens.spacing[3] },
  head: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
})
