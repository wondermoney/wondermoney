import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'
import { externalDestinations } from '@/features/more/link-policy'
import { openApprovedExternalOrAlert } from '@/features/more/open-external'
import { PushOffer } from '@/features/notifications/push-offer'
import { noteFailure } from '@/lib/rating/run-failures'
import { untilUnlocked } from '@/lib/security/app-cover'
import { useConfirmedFeature } from '@/lib/server/use-instance'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { BANK_CONNECTION_RETURN_URL, bankConnectionsHref, isBankConsentAbandoned, parseBankConnectionResultParam, readBankConnectionResult } from './bank-connection-return'
import { ConnectionsScreen, type ConnectionDisconnectFailureState, type ConnectionReconnectFailureState } from './connections-screen'
import { mapBankConnections } from './connection-status-view-model'
import { connectBankHref } from './connect-bank-entry'
import { classifyBankConnectionDisconnectFailure, useBankConnectionDisconnectMutation } from './use-bank-connection-disconnect-mutation'
import { useBankConnections } from './use-bank-connections'
import type { ExistingAccountOfferFailureState } from './existing-account-offers-section'
import { classifyExistingAccountOfferFailure, useDecideExistingAccountOffer, useExistingAccountOffers } from './use-existing-account-offers'
import type { ReconnectCardQuestionFailureState } from './reconnect-card-questions-section'
import { classifyReconnectCardQuestionFailure, useAnswerReconnectCardQuestion, useReconnectCardQuestions } from './use-reconnect-card-questions'
import { classifyStartBankConnectionFailure, useStartBankConnection } from './use-start-bank-connection'

function resolveViewState(query: ReturnType<typeof useBankConnections>) {
  if (query.isAccessTransition) return { status: 'access-transition' as const }
  if (query.data) {
    return { status: 'loaded' as const, rows: mapBankConnections(query.data.connections) }
  }
  if (query.isInitialFailure) {
    const code = (query.error as { code?: string } | null)?.code
    if (code === 'invalid-response') return { status: 'invalid-response' as const }
    if (code === 'http' && (query.error as { status?: number } | null)?.status === 404) {
      return { status: 'invalid-id' as const }
    }
    return { status: 'error' as const }
  }
  if (query.isNotFound) return { status: 'invalid-id' as const }
  return { status: 'loading' as const }
}

export function ConnectionsRoute() {
  const { t } = useTranslation()
  const router = useRouter()
  const params = useLocalSearchParams<{ justStarted?: string; connection?: string }>()
  const query = useBankConnections()
  const state = resolveViewState(query)
  const disconnectMutation = useBankConnectionDisconnectMutation()
  const [disconnectFailure, setDisconnectFailure] = useState<ConnectionDisconnectFailureState | null>(null)
  const start = useStartBankConnection()
  const reconnectInFlight = useRef(false)
  const [consentConnectionId, setConsentConnectionId] = useState<number | null>(null)
  const [reconnectFailure, setReconnectFailure] = useState<ConnectionReconnectFailureState | null>(null)
  // Off by default on a server: offered only once the instance says the operator enabled it.
  const offersSimplefin = useConfirmedFeature((features) => features.bankSyncProviders?.includes('simplefin'))
  // A statement upload needs the server's file storage; without it no import is offered.
  const importAvailable = useConfirmedFeature((features) => features.fileStorage)
  const { offers, refetch: refetchOffers } = useExistingAccountOffers()
  const decideOffer = useDecideExistingAccountOffer()
  const [offerFailure, setOfferFailure] = useState<ExistingAccountOfferFailureState | null>(null)
  const { questions: cardQuestions, refetch: refetchCardQuestions } = useReconnectCardQuestions()
  const answerCardQuestion = useAnswerReconnectCardQuestion()
  const [cardQuestionFailure, setCardQuestionFailure] = useState<ReconnectCardQuestionFailureState | null>(null)
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  const canWrite = access === 'allowed'
  const connectionResult = parseBankConnectionResultParam(params.connection)
  const connectionFailed = connectionResult !== null && connectionResult !== 'success'
  useEffect(() => { if (connectionFailed) noteFailure() }, [connectionFailed])

  return (
    <ConnectionsScreen
      state={state}
      justStarted={params.justStarted === '1'}
      connectionResult={connectionResult}
      refreshing={Boolean(query.isRefreshing)}
      onBack={() => {
        if (router.canGoBack()) router.back()
        else router.replace('/more' as Href)
      }}
      onRetry={() => {
        void query.refetch()
      }}
      onRefresh={() => {
        void query.refetch()
        void refetchAccess()
        void refetchOffers()
        void refetchCardQuestions()
      }}
      onConnectBank={!canWrite ? undefined : () => router.push(connectBankHref('settings'))}
      onConnectSimplefin={canWrite && offersSimplefin ? () => router.push('/more/banking/simplefin/connect' as Href) : undefined}
      // A failed sync's fallback is the staged import every account has: the person picks the account there.
      onImportStatement={canWrite && importAvailable ? () => router.push('/accounts/transactions/import' as Href) : undefined}
      onViewHistory={({ connectionId, provider }, institutionName) => {
        router.push({
          pathname: '/more/banking/history',
          params: {
            connectionId: String(connectionId),
            ...(provider === 'SimpleFIN' ? { provider } : {}),
            ...(institutionName ? { institutionName } : {}),
          },
        } as Href)
      }}
      onDisconnect={!canWrite ? undefined : async (target) => {
        setDisconnectFailure(null)
        try {
          const result = await disconnectMutation.mutateAsync(target)
          if (result?.consentMayRemainOpen) {
            Alert.alert(t('banking.connections.disconnect.consentOpen.title'), t('banking.connections.disconnect.consentOpen.message'), [
              { text: t('common.close'), style: 'cancel' },
              { text: t('banking.connections.disconnect.consentOpen.action'), onPress: () => { void openApprovedExternalOrAlert(externalDestinations.bankConsents, t) } },
            ])
          }
        } catch (error) {
          setDisconnectFailure({ ...target, failure: classifyBankConnectionDisconnectFailure(error) })
        }
      }}
      disconnectingConnection={disconnectMutation.isPending ? (disconnectMutation.variables ?? null) : null}
      disconnectFailure={disconnectFailure}
      // Reconnecting is the connect flow for the row's bank: a new consent, opened in an auth
      // session that returns here. It names the connection it renews, whose accounts the API
      // matches the new session's to, so the user keeps their accounts and history.
      onReconnect={!canWrite ? undefined : ({ bankId, connectionId }) => {
        if (reconnectInFlight.current || start.isPending) return
        reconnectInFlight.current = true
        setConsentConnectionId(connectionId)
        setReconnectFailure(null)
        const finish = () => {
          reconnectInFlight.current = false
          setConsentConnectionId(null)
        }
        start.mutate({ bankId, reconnectConnectionId: connectionId }, {
          onSuccess: async ({ redirectUrl }) => {
            try {
              captureAnalyticsEvent('bank_connection_started', { provider: 'enable_banking' })
              if (!(await untilUnlocked())) return
              const result = await WebBrowser.openAuthSessionAsync(redirectUrl, BANK_CONNECTION_RETURN_URL)
              if (isBankConsentAbandoned(result)) captureAnalyticsEvent('bank_connection_abandoned', { provider: 'enable_banking' })
              router.replace(bankConnectionsHref(readBankConnectionResult(result)) as Href)
              void query.refetch()
              void refetchAccess()
        void refetchOffers()
              void refetchCardQuestions()
            } catch {
              noteFailure()
              setReconnectFailure({ connectionId, failure: 'unavailable' })
              void query.refetch()
            } finally {
              finish()
            }
          },
          onError: (error) => {
            setReconnectFailure({ connectionId, failure: classifyStartBankConnectionFailure(error) })
            finish()
          },
        })
      }}
      reconnectingConnectionId={consentConnectionId ?? (start.isPending ? start.variables?.reconnectConnectionId ?? null : null)}
      reconnectFailure={reconnectFailure}
      existingAccountOffers={offers}
      onDecideExistingAccountOffer={(offerId, choice) => {
        setOfferFailure(null)
        decideOffer.mutate({ offerId, choice }, {
          onError: (error) => setOfferFailure({ offerId, failure: classifyExistingAccountOfferFailure(error) }),
        })
      }}
      decidingExistingAccountOffer={decideOffer.isPending ? (decideOffer.variables ?? null) : null}
      existingAccountOfferFailure={offerFailure}
      reconnectCardQuestions={cardQuestions}
      onAnswerReconnectCardQuestion={(questionId, answer) => {
        setCardQuestionFailure(null)
        answerCardQuestion.mutate({ questionId, answer }, {
          onError: (error) => setCardQuestionFailure({ questionId, failure: classifyReconnectCardQuestionFailure(error) }),
        })
      }}
      answeringReconnectCardQuestion={answerCardQuestion.isPending ? (answerCardQuestion.variables ?? null) : null}
      reconnectCardQuestionFailure={cardQuestionFailure}
      readOnly={!canWrite}
      pushOffer={connectionResult === 'success' ? <PushOffer category="bankSyncAlerts" /> : undefined}
    />
  )
}
