import { fireEvent, render, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import type { BankConnectionDto } from '../connection-status-contract'
import { ConnectionsRoute } from '../connections-route'

jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
const captured = jest.mocked(captureAnalyticsEvent)

let mockConnections: BankConnectionDto[] = []
const connection = (status: BankConnectionDto['status']): BankConnectionDto => ({
  accessType: 'open_banking',
  bankId: 'UFQ6OlJldm9sdXQ',
  connectionId: 42,
  dataFreshAsOf: null,
  expiresAt: null,
  institutionName: 'Revolut',
  provider: 'GoCardless',
  status,
})

const mockReplace = jest.fn()
const mockPush = jest.fn()
const mockBack = jest.fn()
const mockCanGoBack = jest.fn().mockReturnValue(true)
const mockRefetch = jest.fn()
const mockMutateAsync = jest.fn()
let mockParams: { justStarted?: string; connection?: string } = {}
let mockIsPending = false
let mockVariables: { connectionId: number; provider: string } | undefined
let mockFeatures: { bankSyncProviders?: string[]; fileStorage?: boolean } = {}
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { bankSyncProviders?: string[]; fileStorage?: boolean }) => boolean | undefined) => select(mockFeatures) === true,
}))

const mockStartMutate = jest.fn()
let mockStartPending = false
let mockStartVariables: { bankId: string; reconnectConnectionId: null | number } | undefined
const mockOpenAuthSessionAsync = jest.fn()
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: (...args: unknown[]) => mockOpenAuthSessionAsync(...args),
}))
jest.mock('../use-start-bank-connection', () => ({
  useStartBankConnection: () => ({ mutate: mockStartMutate, isPending: mockStartPending, variables: mockStartVariables }),
  classifyStartBankConnectionFailure: jest.requireActual('../use-start-bank-connection').classifyStartBankConnectionFailure,
}))

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, push: mockPush, back: mockBack, canGoBack: mockCanGoBack }),
  useLocalSearchParams: () => mockParams,
}))
jest.mock('../use-bank-connections', () => ({
  useBankConnections: () => ({
    data: { connections: mockConnections },
    isAccessTransition: false,
    isInitialFailure: false,
    isNotFound: false,
    error: null,
    refetch: mockRefetch,
    isRefreshing: false,
  }),
}))
let mockAccess = 'allowed'
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, demo: false, refetch: jest.fn() }) }))
const mockDecideMutate = jest.fn()
const mockRefetchOffers = jest.fn()
jest.mock('../use-existing-account-offers', () => ({
  useExistingAccountOffers: () => ({ offers: [], refetch: mockRefetchOffers }),
  useDecideExistingAccountOffer: () => ({ mutate: mockDecideMutate, isPending: false, variables: undefined }),
  classifyExistingAccountOfferFailure: jest.requireActual('../use-existing-account-offers').classifyExistingAccountOfferFailure,
}))
const mockRefetchCardQuestions = jest.fn()
jest.mock('../use-reconnect-card-questions', () => ({
  useReconnectCardQuestions: () => ({ questions: [], refetch: mockRefetchCardQuestions }),
  useAnswerReconnectCardQuestion: () => ({ mutate: jest.fn(), isPending: false, variables: undefined }),
  classifyReconnectCardQuestionFailure: jest.requireActual('../use-reconnect-card-questions').classifyReconnectCardQuestionFailure,
}))
jest.mock('../use-bank-connection-disconnect-mutation', () => ({
  useBankConnectionDisconnectMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: mockIsPending,
    variables: mockVariables,
  }),
  classifyBankConnectionDisconnectFailure: jest.requireActual('../use-bank-connection-disconnect-mutation').classifyBankConnectionDisconnectFailure,
}))
jest.mock('@/features/notifications/push-offer', () => ({ PushOffer: ({ category }: { category: string }) => category }))
jest.mock('../connections-screen', () => ({
  ConnectionsScreen: (props: {
    justStarted: boolean
    connectionResult: string | null
    onConnectBank: () => void
    onConnectSimplefin?: () => void
    onBack: () => void
    onRefresh: () => void
    onDisconnect: (target: { connectionId: number; provider: string }) => Promise<void>
    onViewHistory: (target: { connectionId: number; provider: string }, institutionName: string | null) => void
    disconnectingConnection: { connectionId: number; provider: string } | null
    disconnectFailure: { connectionId: number; provider: string; failure: string } | null
    onImportStatement?: () => void
    onReconnect: (target: { bankId: string; connectionId: number }) => void
    reconnectingConnectionId: number | null
    reconnectFailure: { connectionId: number; failure: string } | null
    onDecideExistingAccountOffer: (offerId: number, choice: string) => void
    existingAccountOfferFailure: { offerId: number; failure: string } | null
    pushOffer?: ReactNode
  }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return (
      <>
        <Native.Text testID="pushOffer">{props.pushOffer ?? 'none'}</Native.Text>
        <Native.Text testID="justStarted">{String(props.justStarted)}</Native.Text>
        <Native.Text testID="connectionResult">{String(props.connectionResult)}</Native.Text>
        <Native.Text testID="disconnecting">{props.disconnectingConnection ? `${props.disconnectingConnection.provider}:${props.disconnectingConnection.connectionId}` : 'null'}</Native.Text>
        <Native.Text testID="disconnectFailure">{props.disconnectFailure ? `${props.disconnectFailure.provider}:${props.disconnectFailure.connectionId}:${props.disconnectFailure.failure}` : 'none'}</Native.Text>
        {props.onConnectSimplefin ? (
          <Native.Pressable accessibilityRole="button" accessibilityLabel="ConnectSimplefin" onPress={props.onConnectSimplefin}><Native.Text>Connect SimpleFIN</Native.Text></Native.Pressable>
        ) : null}
        <Native.Pressable accessibilityRole="button" accessibilityLabel="SimplefinHistory" onPress={() => props.onViewHistory({ connectionId: 7, provider: 'SimpleFIN' }, 'Credit Union')}><Native.Text>SimpleFIN history</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="EnableBankingHistory" onPress={() => props.onViewHistory({ connectionId: 7, provider: 'EnableBanking' }, null)}><Native.Text>Enable Banking history</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="DisconnectSimplefin" onPress={() => void props.onDisconnect({ connectionId: 7, provider: 'SimpleFIN' })}><Native.Text>Disconnect SimpleFIN</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="ConnectBank" onPress={props.onConnectBank}><Native.Text>Connect</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Refresh" onPress={props.onRefresh}><Native.Text>Refresh</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Disconnect" onPress={() => void props.onDisconnect({ connectionId: 42, provider: 'EnableBanking' })}><Native.Text>Disconnect</Native.Text></Native.Pressable>
        {props.onImportStatement ? <Native.Pressable accessibilityRole="button" accessibilityLabel="ImportStatement" onPress={props.onImportStatement}><Native.Text>Import statement</Native.Text></Native.Pressable> : null}
        <Native.Text testID="reconnecting">{String(props.reconnectingConnectionId)}</Native.Text>
        <Native.Text testID="reconnectFailure">{props.reconnectFailure ? `${props.reconnectFailure.connectionId}:${props.reconnectFailure.failure}` : 'none'}</Native.Text>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="Reconnect" onPress={() => props.onReconnect({ bankId: 'UFQ6OlJldm9sdXQ', connectionId: 42 })}><Native.Text>Reconnect</Native.Text></Native.Pressable>
        <Native.Pressable accessibilityRole="button" accessibilityLabel="UseExisting" onPress={() => props.onDecideExistingAccountOffer(5, 'use_existing')}><Native.Text>Use existing</Native.Text></Native.Pressable>
        <Native.Text testID="offerFailure">{props.existingAccountOfferFailure ? `${props.existingAccountOfferFailure.offerId}:${props.existingAccountOfferFailure.failure}` : 'none'}</Native.Text>
      </>
    )
  },
}))

describe('ConnectionsRoute', () => {
  beforeEach(() => {
    mockReplace.mockClear(); mockPush.mockClear(); mockBack.mockClear(); mockCanGoBack.mockReset().mockReturnValue(true)
    mockRefetch.mockClear(); mockParams = {}
    mockMutateAsync.mockReset(); mockIsPending = false; mockVariables = undefined; mockFeatures = {}
    mockConnections = []; captured.mockClear()
    mockStartMutate.mockReset(); mockStartPending = false; mockStartVariables = undefined
    mockOpenAuthSessionAsync.mockReset()
    mockDecideMutate.mockReset(); mockRefetchOffers.mockClear()
  })

  describe('an account already in the household', () => {
    it('hands the choice to the mutation', async () => {
      const view = await render(<ConnectionsRoute />)
      await fireEvent.press(view.getByRole('button', { name: 'UseExisting' }))
      expect(mockDecideMutate).toHaveBeenCalledWith({ offerId: 5, choice: 'use_existing' }, expect.anything())
    })

    it('keys a failed choice by its offer', async () => {
      mockDecideMutate.mockImplementation((_input: unknown, options: { onError: (error: unknown) => void }) => {
        options.onError(new ApiError('http', 409, { serverCode: 'existing_account_unavailable' }))
      })
      const view = await render(<ConnectionsRoute />)
      await fireEvent.press(view.getByRole('button', { name: 'UseExisting' }))
      expect(view.getByTestId('offerFailure')).toHaveTextContent('5:unavailable')
    })
  })

  describe('reconnecting a bank', () => {
    it('starts a new connection for the bank that renews the chosen one, opens its consent and returns to the list with the outcome', async () => {
      mockOpenAuthSessionAsync.mockResolvedValue({ type: 'success', url: 'wondermoney://more/banking?enableBankingConnection=success' })
      mockStartMutate.mockImplementation((_input: unknown, options: { onSuccess: (data: { redirectUrl: string }) => void }) => {
        options.onSuccess({ redirectUrl: 'https://bank.example/consent' })
      })
      const view = await render(<ConnectionsRoute />)

      await fireEvent.press(view.getByRole('button', { name: 'Reconnect' }))
      await Promise.resolve()

      expect(mockStartMutate).toHaveBeenCalledWith({ bankId: 'UFQ6OlJldm9sdXQ', reconnectConnectionId: 42 }, expect.anything())
      expect(mockOpenAuthSessionAsync).toHaveBeenCalledWith('https://bank.example/consent', 'wondermoney://more/banking')
      expect(mockReplace).toHaveBeenCalledWith({ pathname: '/more/banking', params: { justStarted: '1', connection: 'success' } })
      expect(captured.mock.calls).toEqual([['bank_connection_started', { provider: 'enable_banking' }]])
    })

    it('keeps reconnect in flight until the consent browser closes', async () => {
      let closeConsent!: (result: { type: 'cancel' }) => void
      mockOpenAuthSessionAsync.mockImplementation(() => new Promise((resolve) => { closeConsent = resolve }))
      mockStartMutate.mockImplementation((_input: unknown, options: { onSuccess: (data: { redirectUrl: string }) => void }) => {
        options.onSuccess({ redirectUrl: 'https://bank.example/consent' })
      })
      const view = await render(<ConnectionsRoute />)
      const reconnect = view.getByRole('button', { name: 'Reconnect' })
      await fireEvent.press(reconnect)
      expect(view.getByTestId('reconnecting')).toHaveTextContent('42')
      await fireEvent.press(reconnect)
      expect(mockStartMutate).toHaveBeenCalledTimes(1)
      expect(mockOpenAuthSessionAsync).toHaveBeenCalledTimes(1)

      closeConsent({ type: 'cancel' })
      await waitFor(() => expect(view.getByTestId('reconnecting')).toHaveTextContent('null'))
    })

    it('records an abandoned reconnect when the consent page is closed', async () => {
      mockOpenAuthSessionAsync.mockResolvedValue({ type: 'cancel' })
      mockStartMutate.mockImplementation((_input: unknown, options: { onSuccess: (data: { redirectUrl: string }) => void }) => {
        options.onSuccess({ redirectUrl: 'https://bank.example/consent' })
      })
      const view = await render(<ConnectionsRoute />)

      await fireEvent.press(view.getByRole('button', { name: 'Reconnect' }))
      await waitFor(() => expect(captured).toHaveBeenCalledTimes(2))

      expect(captured.mock.calls).toEqual([
        ['bank_connection_started', { provider: 'enable_banking' }],
        ['bank_connection_abandoned', { provider: 'enable_banking' }],
      ])
    })

    it('shows a classified failure on the row when the connection cannot start', async () => {
      mockStartMutate.mockImplementation((_input: unknown, options: { onError: (error: unknown) => void }) => {
        options.onError(new ApiError('http', 404))
      })
      const view = await render(<ConnectionsRoute />)

      await fireEvent.press(view.getByRole('button', { name: 'Reconnect' }))

      expect(view.getByTestId('reconnectFailure')).toHaveTextContent('42:not-found')
      expect(mockOpenAuthSessionAsync).not.toHaveBeenCalled()
    })

    it('shows a failure on the same row when the consent browser cannot open', async () => {
      mockOpenAuthSessionAsync.mockRejectedValue(new Error('Browser unavailable'))
      mockStartMutate.mockImplementation((_input: unknown, options: { onSuccess: (data: { redirectUrl: string }) => void }) => {
        options.onSuccess({ redirectUrl: 'https://bank.example/consent' })
      })
      const view = await render(<ConnectionsRoute />)

      await fireEvent.press(view.getByRole('button', { name: 'Reconnect' }))
      await waitFor(() => expect(view.getByTestId('reconnectFailure')).toHaveTextContent('42:unavailable'))
      expect(mockReplace).not.toHaveBeenCalled()
    })

    it('passes through the connection being reconnected while it starts', async () => {
      mockStartPending = true
      mockStartVariables = { bankId: 'UFQ6OlJldm9sdXQ', reconnectConnectionId: 42 }
      const view = await render(<ConnectionsRoute />)
      expect(view.getByTestId('reconnecting')).toHaveTextContent('42')
    })
  })

  // A connection's outcome is recorded by the API (`bank_connection_completed`,
  // `bank_connection_failed`), so the screen sends nothing as it settles.
  it('sends no analytics when a connection settles, completes or fails while polling', async () => {
    mockConnections = [connection('processing')]
    const view = await render(<ConnectionsRoute />)
    mockConnections = [connection('connected'), connection('expired')]
    await view.rerender(<ConnectionsRoute />)

    expect(captured).not.toHaveBeenCalled()
    await view.unmount()
  })

  it('navigates to the institution picker when connecting a bank', async () => {
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'ConnectBank' }))
    expect(mockPush).toHaveBeenCalledWith('/more/banking/connect?entry=settings')
  })

  it('surfaces the justStarted marker from the route params', async () => {
    mockParams = { justStarted: '1' }
    const view = await render(<ConnectionsRoute />)
    expect(view.getByTestId('justStarted')).toHaveTextContent('true')
  })

  it('passes on a known connection outcome and drops anything else', async () => {
    mockParams = { justStarted: '1', connection: 'success' }
    const view = await render(<ConnectionsRoute />)
    expect(view.getByTestId('connectionResult')).toHaveTextContent('success')

    mockParams = { justStarted: '1', connection: 'https://evil.example' }
    const other = await render(<ConnectionsRoute />)
    expect(other.getByTestId('connectionResult')).toHaveTextContent('null')
  })

  it.each([
    ['success', 'bankSyncAlerts'],
    ['error', 'none'],
    ['no_accounts', 'none'],
    [undefined, 'none'],
  ])('after a connection that ended in %s, the bank alerts push offer is: %s', async (connection, expected) => {
    mockParams = { justStarted: '1', connection }
    const view = await render(<ConnectionsRoute />)
    expect(view.getByTestId('pushOffer')).toHaveTextContent(expected)
  })

  it.each([
    ['success', false],
    ['error', true],
    ['no_accounts', true],
  ])('a connection that ended in %s counts as a failure for the rating prompt: %s', async (connection, failed) => {
    resetFailures()
    mockParams = { justStarted: '1', connection }
    await render(<ConnectionsRoute />)
    expect(hasAnythingFailed()).toBe(failed)
  })

  it('does not surface justStarted without the marker', async () => {
    const view = await render(<ConnectionsRoute />)
    expect(view.getByTestId('justStarted')).toHaveTextContent('false')
  })

  it('refreshes through the same query refetch as retry', async () => {
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Refresh' }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)
  })

  it('disconnects through the mutation and clears any prior failure', async () => {
    mockMutateAsync.mockResolvedValue(undefined)
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Disconnect' }))
    expect(mockMutateAsync).toHaveBeenCalledWith({ connectionId: 42, provider: 'EnableBanking' })
    expect(view.getByTestId('disconnectFailure')).toHaveTextContent('none')
  })

  it.each([[true, 1], [false, 0]])('points to where the consent can be ended only when it may stay open (%s)', async (consentMayRemainOpen, alerts) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    mockMutateAsync.mockResolvedValue({ consentMayRemainOpen })
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(mockMutateAsync).toHaveBeenCalled())
    expect(alert).toHaveBeenCalledTimes(alerts)
    alert.mockRestore()
  })

  it('surfaces a classified failure when the disconnect mutation rejects', async () => {
    mockMutateAsync.mockRejectedValue(new ApiError('http', 404))
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Disconnect' }))
    expect(view.getByTestId('disconnectFailure')).toHaveTextContent('EnableBanking:42:not-found')
  })

  it('passes through the pending connection id while disconnecting', async () => {
    mockIsPending = true
    mockVariables = { connectionId: 42, provider: 'EnableBanking' }
    const view = await render(<ConnectionsRoute />)
    expect(view.getByTestId('disconnecting')).toHaveTextContent('EnableBanking:42')
  })

  it('sends a failed sync to the transaction import, where the person picks the account', async () => {
    mockFeatures = { fileStorage: true }
    const view = await render(<ConnectionsRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'ImportStatement' }))
    expect(mockPush).toHaveBeenCalledWith('/accounts/transactions/import')
  })

  it('offers no import on a server without file storage, where the upload would fail', async () => {
    mockFeatures = { fileStorage: false }
    const view = await render(<ConnectionsRoute />)
    expect(view.queryByRole('button', { name: 'ImportStatement' })).not.toBeOnTheScreen()
  })

  describe('SimpleFIN', () => {
    it('hides Connect with SimpleFIN unless the server lists the simplefin provider', async () => {
      mockFeatures = { bankSyncProviders: ['enable_banking'] }
      const without = await render(<ConnectionsRoute />)
      expect(without.queryByRole('button', { name: 'ConnectSimplefin' })).not.toBeOnTheScreen()
      await without.unmount()

      mockFeatures = {}
      const older = await render(<ConnectionsRoute />)
      expect(older.queryByRole('button', { name: 'ConnectSimplefin' })).not.toBeOnTheScreen()
    })

    it('offers Connect with SimpleFIN when the server enables it, and opens its token screen', async () => {
      mockFeatures = { bankSyncProviders: ['enable_banking', 'simplefin'] }
      const view = await render(<ConnectionsRoute />)
      await fireEvent.press(view.getByRole('button', { name: 'ConnectSimplefin' }))
      expect(mockPush).toHaveBeenCalledWith('/more/banking/simplefin/connect')
    })

    it('carries the SimpleFIN provider into the history route, and leaves it out for Enable Banking', async () => {
      const view = await render(<ConnectionsRoute />)
      await fireEvent.press(view.getByRole('button', { name: 'SimplefinHistory' }))
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/more/banking/history', params: { connectionId: '7', provider: 'SimpleFIN', institutionName: 'Credit Union' } })
      await fireEvent.press(view.getByRole('button', { name: 'EnableBankingHistory' }))
      expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/more/banking/history', params: { connectionId: '7' } })
    })

    it('disconnects a SimpleFIN connection with its provider and keys the failure by it', async () => {
      mockMutateAsync.mockRejectedValue(new ApiError('http', 404))
      const view = await render(<ConnectionsRoute />)
      await fireEvent.press(view.getByRole('button', { name: 'DisconnectSimplefin' }))
      expect(mockMutateAsync).toHaveBeenCalledWith({ connectionId: 7, provider: 'SimpleFIN' })
      expect(view.getByTestId('disconnectFailure')).toHaveTextContent('SimpleFIN:7:not-found')
    })
  })
})
