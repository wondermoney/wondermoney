import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler } from 'react-native'

import { useServerSwitch } from '@/components/providers/server-switch-provider'
import { ConnectServerScreen } from '@/features/auth/connect-server-screen'
import { hostOf } from '@/lib/server/server-connection'

import { BootstrapScreen } from './bootstrap-screen'
import { useHideNativeSplash } from './native-splash'

/**
 * The start stopped because the server did not answer. Retry comes first; someone with their own
 * server, or whose server is gone, can also choose another one here, before any route is mounted.
 */
export function StartupErrorScreen({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  const serverSwitch = useServerSwitch()
  const [choosingServer, setChoosingServer] = useState(false)
  useHideNativeSplash()

  useEffect(() => {
    if (!choosingServer) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setChoosingServer(false)
      return true
    })
    return () => subscription.remove()
  }, [choosingServer])

  if (choosingServer) return <ConnectServerScreen onBack={() => setChoosingServer(false)} />

  return (
    <BootstrapScreen
      errorDetail={serverSwitch ? t('startup.unreachable', { host: hostOf(serverSwitch.apiBaseUrl) }) : undefined}
      errorLabel={t('error')}
      onRetry={onRetry}
      otherAction={serverSwitch ? { label: t('auth.server.change'), onPress: () => setChoosingServer(true) } : undefined}
      retryLabel={t('retry')}
    />
  )
}
