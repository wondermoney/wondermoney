import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { externalDestinations } from '@/features/more/link-policy'
import { openApprovedExternalOrAlert } from '@/features/more/open-external'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { bankConnectionsHref } from './bank-connection-return'
import { SimplefinConnectScreen } from './simplefin-connect-screen'
import { classifySimplefinConnectFailure, type SimplefinConnectFailure, useConnectSimplefin } from './use-connect-simplefin'

/**
 * Connect with SimpleFIN → `POST /v1/banking/simplefin/connections` → back to the connections
 * list with the success notice, where the new connection shows `processing` and the list polls
 * it until its first sync settles. A failure stays on this screen.
 *
 * The mutation is reset as soon as it settles, so the token does not stay in its `variables`.
 * Analytics carry no token, no error text and no institution, the same as the Enable Banking flow.
 */
export function SimplefinConnectRoute() {
  const router = useRouter()
  const { t } = useTranslation()
  const connect = useConnectSimplefin()
  const [failure, setFailure] = useState<SimplefinConnectFailure | null>(null)
  const guard = useDiscardGuard({ busy: connect.isPending })

  return (
    <SimplefinConnectScreen
      submitting={connect.isPending}
      failure={failure}
      onBack={() => void guard.leave(() => {
        if (router.canGoBack()) router.back()
        else router.replace('/more/banking' as Href)
      })}
      onDirtyChange={guard.setDirty}
      onOpenBridge={() => {
        void openApprovedExternalOrAlert(externalDestinations.simplefinBridge, t)
      }}
      onSubmit={(setupToken) => {
        setFailure(null)
        // Sending the token is SimpleFIN's start, as on web; the server records how it ends.
        captureAnalyticsEvent('bank_connection_started', { provider: 'simplefin' })
        connect.mutate(setupToken, {
          onSuccess: () => {
            guard.release()
            router.replace(bankConnectionsHref('success') as Href)
          },
          onError: (error) => {
            setFailure(classifySimplefinConnectFailure(error))
          },
          onSettled: () => {
            connect.reset()
          },
        })
      }}
    />
  )
}
