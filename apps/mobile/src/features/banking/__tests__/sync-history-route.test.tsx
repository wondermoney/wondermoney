import { fireEvent, render } from '@testing-library/react-native'

import { SyncHistoryRoute } from '../sync-history-route'

let mockParams: { connectionId?: string | string[]; institutionName?: string; provider?: string } = {}
const mockUseBankSyncHistory = jest.fn()

jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}))
jest.mock('../use-bank-sync-history', () => ({
  useBankSyncHistory: (...args: unknown[]) => mockUseBankSyncHistory(...args),
}))
jest.mock('../sync-history-screen', () => ({
  SyncHistoryScreen: ({ onRetry, state }: { onRetry?: () => void; state: { status: string } }) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    return <><Native.Text>{state.status}</Native.Text>{onRetry ? <Native.Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={onRetry} /> : null}</>
  },
}))

describe('SyncHistoryRoute', () => {
  beforeEach(() => {
    mockUseBankSyncHistory.mockReset().mockReturnValue({ data: undefined, isError: false, isFetching: true, isNotFound: false, refetch: jest.fn() })
  })

  it('reads a SimpleFIN connection with the SimpleFIN provider', async () => {
    mockParams = { connectionId: '7', provider: 'SimpleFIN' }
    await render(<SyncHistoryRoute />)
    expect(mockUseBankSyncHistory).toHaveBeenCalledWith(7, 'SimpleFIN')
  })

  it.each([['7e0'], ['0x7'], [['7']]])('rejects the malformed connection id %p without offering a request', async (connectionId) => {
    mockParams = { connectionId }
    const view = await render(<SyncHistoryRoute />)
    expect(mockUseBankSyncHistory).toHaveBeenLastCalledWith(null, 'EnableBanking')
    expect(view.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('can retry a valid connection after a failed read', async () => {
    const refetch = jest.fn()
    mockParams = { connectionId: '7' }
    mockUseBankSyncHistory.mockReturnValue({ data: undefined, isError: true, refetch })
    const view = await render(<SyncHistoryRoute />)
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('reads any other connection as Enable Banking', async () => {
    mockParams = { connectionId: '7' }
    await render(<SyncHistoryRoute />)
    expect(mockUseBankSyncHistory).toHaveBeenLastCalledWith(7, 'EnableBanking')

    mockParams = { connectionId: '7', provider: 'Plaid' }
    await render(<SyncHistoryRoute />)
    expect(mockUseBankSyncHistory).toHaveBeenLastCalledWith(7, 'EnableBanking')
  })
})
