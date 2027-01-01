import { act, render, waitFor } from '@testing-library/react-native'

import { ApiError } from '@/lib/api/errors'
import { inTimeZone } from '@/test/time-zone'

import { RecurringRoute } from './recurring-route'
import { recurringItemFixture, recurringSummaryFixture } from './test-fixtures'

const mockAccounts = jest.fn()
const mockItems = jest.fn()
const mockSummary = jest.fn()
const mockOccurrences = jest.fn()
const mockCategories = jest.fn()
const mockMutation = jest.fn()
const mockBlockAccess = jest.fn()
const mockPush = jest.fn()
let mockScreenProps: Record<string, unknown>
const mockTrack = jest.fn()
let mockReview: string | undefined
let mockAccess: 'checking' | 'allowed' | 'refused' = 'allowed'
const mockRefetchAccess = jest.fn()
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: mockRefetchAccess }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockTrack(...args) }))
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ review: mockReview }), useRouter: () => ({ replace: jest.fn(), push: mockPush }), usePreventRemove: () => jest.fn() }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ blockAccess: mockBlockAccess }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockAccounts() }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => mockCategories() }))
jest.mock('./use-recurring-items', () => ({ useRecurringItems: () => mockItems() }))
jest.mock('./use-recurring-mutations', () => ({ useRecurringMutations: () => mockMutation() }))
jest.mock('./use-recurring-summary', () => ({ useRecurringSummary: () => mockSummary() }))
jest.mock('./use-recurring-occurrences', () => ({ useRecurringOccurrences: (from: string, to: string) => mockOccurrences(from, to) }))
jest.mock('./recurring-screen', () => ({ RecurringScreen: (props: { state: { status: string } }) => { mockScreenProps = props; const Native = jest.requireActual<typeof import('react-native')>('react-native'); return <Native.Text>{props.state.status}</Native.Text> } }))

const base = { isAccessTransition: false, isLoading: false, isRefreshFailure: false, isRefreshing: false, error: null, refetch: jest.fn() }
describe('RecurringRoute', () => {
  beforeEach(() => { mockAccounts.mockReset(); mockItems.mockReset(); mockSummary.mockReset(); mockOccurrences.mockReset(); mockOccurrences.mockReturnValue({ ...base, refetch: jest.fn().mockResolvedValue({ isError: false }), data: { items: [] } }); mockBlockAccess.mockReset(); mockPush.mockReset(); mockCategories.mockReturnValue({ ...base, data: { categories: [] }, isError: false }); mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync: jest.fn() }) })
  it.each([['allowed', false], ['checking', true], ['refused', true]] as const)('reads the payments only unless the household takes changes: %s', async (access, readOnly) => {
    mockAccess = access
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2 }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [recurringItemFixture] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    await render(<RecurringRoute />)
    expect(mockScreenProps.readOnly).toBe(readOnly)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)().catch(() => undefined) })
    expect(mockRefetchAccess).toHaveBeenCalled()
    mockAccess = 'allowed'
  })
  it('tells the list which accounts are shared as view only', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, myAccess: 'read' }, { accountKey: 3, myAccess: 'write' }, { accountKey: 4 }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [recurringItemFixture] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    await render(<RecurringRoute />)
    expect([...mockScreenProps.readOnlyAccounts as Set<number>]).toEqual([2])
  })
  it('counts acknowledged Budget queue decisions separately from opening, failing or editing history', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2 }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [
      { ...recurringItemFixture, status: 'candidate', confidenceScore: 80 },
      { ...recurringItemFixture, recurringSeriesKey: 8 },
    ] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const mutateAsync = jest.fn()
    mockMutation.mockReturnValue({ mutateAsync })
    const view = await render(<RecurringRoute />)
    const decide = (action: string, id: number) => (mockScreenProps[action] as (key: number) => Promise<string>)(id)
    await decide('onConfirm', 7)
    mockReview = 'budget'
    await view.rerender(<RecurringRoute />)
    expect(mockScreenProps.openReview).toBe(true)
    mutateAsync.mockRejectedValueOnce(new ApiError('network'))
    await decide('onConfirm', 7)
    await decide('onDismiss', 8)
    expect(mockTrack).not.toHaveBeenCalled()
    await decide('onConfirm', 7)
    await decide('onDismiss', 7)
    const completed = ['in_app_nudge_interacted', { nudge: 'recurring_review', action: 'completed' }]
    expect(mockTrack.mock.calls).toEqual([completed, completed])
    mockReview = undefined
  })
  it('maps no-account separately from an empty recurring list', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const view = await render(<RecurringRoute />)
    expect(view.getByText('no-account')).toBeOnTheScreen()
  })
  it('adds an account through the shared create screen, which opens the new account on its first transactions', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    await render(<RecurringRoute />)
    const addAccount = mockScreenProps.onAddAccount as () => void
    addAccount()
    // `/accounts/create` is OfflineAccountCreateRoute: its own tests cover opening the new account.
    expect(mockPush).toHaveBeenCalledWith('/accounts/create')
  })
  it('maps loaded and retained stale states', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] }, isRefreshFailure: true })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const view = await render(<RecurringRoute />)
    expect(view.getByText('refresh-error')).toBeOnTheScreen()
  })
  it('renders payment rows while the independent summary is still loading', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [recurringItemFixture] } })
    mockSummary.mockReturnValue({ ...base, isLoading: true })
    await render(<RecurringRoute />)
    expect(mockScreenProps.state).toMatchObject({
      status: 'loaded',
      rows: [{ name: 'Music service' }],
      summaryLoading: true,
      summaryUnavailable: false,
    })
  })

  it('keeps verified payments visible when the separate summary response is invalid', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [recurringItemFixture] } })
    mockSummary.mockReturnValue({ ...base, error: new ApiError('invalid-response') })
    await render(<RecurringRoute />)
    expect(mockScreenProps.state).toMatchObject({
      status: 'loaded',
      rows: [{ name: 'Music service' }],
      summaryUnavailable: true,
    })
  })
  it('shows when only the agenda failed to refresh while keeping its cached entries', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    mockOccurrences.mockReturnValue({ ...base, isRefreshFailure: true, data: { items: [] } })

    const view = await render(<RecurringRoute />)

    expect(view.getByText('refresh-error')).toBeOnTheScreen()
  })
  describe('in New York', () => {
    inTimeZone('America/New_York')

    it('puts each payment on its own day, on either side of the month end', async () => {
      mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
      mockItems.mockReturnValue({ ...base, data: { items: [] } })
      mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
      const item = { currency: 'EUR', expectedAmount: 10, name: 'Rent', seriesKey: 1, status: 'paid' }
      const items = [
        { ...item, date: '2026-02-28T00:00:00.000Z' },
        { ...item, date: '2026-04-01T02:30:00.000Z', name: 'March payment' },
        { ...item, date: '2026-04-01T00:00:00.000Z' },
      ]
      mockOccurrences.mockImplementation((from: string, to: string) => ({
        ...base,
        data: { items: items.filter((occurrence) => occurrence.date.slice(0, 10) >= from && occurrence.date.slice(0, 10) <= to) },
      }))
      await render(<RecurringRoute />)

      const changeMonth = mockScreenProps.onAgendaMonthChange as (month: string) => void
      await act(() => changeMonth('2026-03'))

      expect(mockOccurrences).toHaveBeenLastCalledWith('2026-02-22', '2026-04-06')
      expect(mockScreenProps.state).toMatchObject({ agenda: [{ day: '2026-02-28' }, { day: '2026-03-31', entries: [{ name: 'March payment' }] }, { day: '2026-04-01', entries: [{ name: 'Rent' }] }] })
    })
  })
  it('retries categories when refreshing an agenda whose category picker is unavailable', async () => {
    const refetch = jest.fn().mockResolvedValue({ isError: false })
    const success = { ...base, refetch: jest.fn().mockResolvedValue({ isError: false }) }
    mockCategories.mockReturnValue({ ...base, refetch, isError: true, data: undefined })
    mockAccounts.mockReturnValue({ ...success, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...success, data: { items: [] } })
    mockSummary.mockReturnValue({ ...success, data: recurringSummaryFixture })
    await render(<RecurringRoute />)
    expect(mockScreenProps.categoriesUnavailable).toBe(true)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)() })
    expect(refetch).toHaveBeenCalledTimes(1)
  })
  it('keeps demo, category ownership, network, and cancellation outcomes distinct', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const mutateAsync = jest.fn()
      .mockRejectedValueOnce(new ApiError('http', 404))
      .mockRejectedValueOnce(new ApiError('network'))
      .mockRejectedValueOnce(new ApiError('cancelled'))
      .mockRejectedValueOnce(new ApiError('demo-forbidden', 403))
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    const update = mockScreenProps.onUpdate as (id: number, metadata: { displayName: string }) => Promise<string>
    const confirm = mockScreenProps.onConfirm as (id: number) => Promise<string>
    await expect(update(7, { displayName: 'Rent' })).resolves.toBe('category')
    await expect(confirm(7)).resolves.toBe('network')
    await expect(confirm(7)).resolves.toBe('cancelled')
    await act(async () => { await expect(confirm(7)).resolves.toBe('demo') })
    await waitFor(() => expect(mockScreenProps.demoReadOnly).toBe(true))
    await expect((mockScreenProps.onConfirm as (id: number) => Promise<string>)(7)).resolves.toBe('demo')
    expect(mutateAsync).toHaveBeenCalledTimes(4)
  })
  it('wires onRestore to a restore mutation', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const mutateAsync = jest.fn().mockResolvedValue(undefined)
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    await expect((mockScreenProps.onRestore as (id: number) => Promise<string>)(7)).resolves.toBe('success')
    expect(mutateAsync).toHaveBeenCalledWith({ kind: 'restore', id: 7 })
  })
  it('transitions MFA errors without reporting an ordinary failure', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync: jest.fn().mockRejectedValue(new ApiError('mfa-required', 403)) })
    await render(<RecurringRoute />)
    await expect((mockScreenProps.onConfirm as (id: number) => Promise<string>)(7)).resolves.toBe('mfa')
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
  })
  it('gates an ambiguous scan until a successful manual recurring refresh', async () => {
    const accountRefetch = jest.fn().mockResolvedValue({ isError: false })
    const itemRefetch = jest.fn().mockResolvedValueOnce({ isError: true }).mockResolvedValueOnce({ isError: false })
    const summaryRefetch = jest.fn().mockResolvedValue({ isError: false })
    mockAccounts.mockReturnValue({ ...base, refetch: accountRefetch, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, refetch: itemRefetch, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, refetch: summaryRefetch, data: recurringSummaryFixture })
    const mutateAsync = jest.fn().mockRejectedValue(new ApiError('network'))
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    await act(async () => { await expect((mockScreenProps.onScan as () => Promise<string>)()).resolves.toBe('unknown') })
    await waitFor(() => expect(mockScreenProps.scanNeedsRefresh).toBe(true))
    await expect((mockScreenProps.onScan as () => Promise<string>)()).resolves.toBe('unknown')
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)() })
    expect(mockScreenProps.scanNeedsRefresh).toBe(true)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)() })
    await waitFor(() => expect(mockScreenProps.scanNeedsRefresh).toBe(false))
  })
  it('leaves every change open after a scan that never left the phone', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const mutateAsync = jest.fn().mockRejectedValue(new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' }))
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    await act(async () => { await expect((mockScreenProps.onScan as () => Promise<string>)()).resolves.toBe('error') })
    expect(mockScreenProps.scanNeedsRefresh).toBe(false)
    await expect((mockScreenProps.onConfirm as (id: number) => Promise<string>)(7)).resolves.toBe('error')
    expect(mutateAsync).toHaveBeenCalledTimes(2)
  })
  it('treats an invalid scan response as ambiguous and blocks every write until both recurring refreshes succeed', async () => {
    const accountRefetch = jest.fn().mockResolvedValue({ isError: false })
    const itemRefetch = jest.fn().mockResolvedValue({ isError: false })
    const summaryRefetch = jest.fn().mockResolvedValueOnce({ isError: true }).mockResolvedValueOnce({ isError: false })
    mockAccounts.mockReturnValue({ ...base, refetch: accountRefetch, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, refetch: itemRefetch, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, refetch: summaryRefetch, data: recurringSummaryFixture })
    const mutateAsync = jest.fn().mockRejectedValue(new ApiError('invalid-response'))
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    await act(async () => { await expect((mockScreenProps.onScan as () => Promise<string>)()).resolves.toBe('unknown') })
    await waitFor(() => expect(mockScreenProps.scanNeedsRefresh).toBe(true))
    await expect((mockScreenProps.onScan as () => Promise<string>)()).resolves.toBe('unknown')
    await expect((mockScreenProps.onConfirm as (id: number) => Promise<string>)(7)).resolves.toBe('unknown')
    await expect((mockScreenProps.onUpdate as (id: number, value: object) => Promise<string>)(7, { displayName: 'Rent' })).resolves.toBe('unknown')
    expect(mutateAsync).toHaveBeenCalledTimes(1)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)() })
    expect(mockScreenProps.scanNeedsRefresh).toBe(true)
    await act(async () => { await (mockScreenProps.onRefresh as () => Promise<void>)() })
    await waitFor(() => expect(mockScreenProps.scanNeedsRefresh).toBe(false))
  })
  it('keeps scan access, MFA, cancellation, demo, and general failures distinct', async () => {
    mockAccounts.mockReturnValue({ ...base, data: { accounts: [{ accountKey: 2, accountName: 'Daily account' }] } })
    mockItems.mockReturnValue({ ...base, data: { items: [] } })
    mockSummary.mockReturnValue({ ...base, data: recurringSummaryFixture })
    const mutateAsync = jest.fn()
      .mockRejectedValueOnce(new ApiError('http', 403))
      .mockRejectedValueOnce(new ApiError('mfa-required', 401))
      .mockRejectedValueOnce(new ApiError('cancelled'))
      .mockRejectedValueOnce(new ApiError('http', 500))
      .mockRejectedValueOnce(new ApiError('demo-forbidden', 403))
    mockMutation.mockReturnValue({ isPending: false, variables: undefined, mutateAsync })
    await render(<RecurringRoute />)
    const scan = () => (mockScreenProps.onScan as () => Promise<string>)()
    await expect(scan()).resolves.toBe('access')
    await expect(scan()).resolves.toBe('mfa')
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    await expect(scan()).resolves.toBe('cancelled')
    await expect(scan()).resolves.toBe('error')
    await act(async () => { await expect(scan()).resolves.toBe('demo') })
    await waitFor(() => expect(mockScreenProps.demoReadOnly).toBe(true))
  })
})
