import { act, render } from '@testing-library/react-native'

import { PortfolioActivityRoute } from './portfolio-activity-route'

const mockUseActivity = jest.fn()
const mockReplace = jest.fn()
const mockDeleteMutateAsync = jest.fn()
const mockEditMutateAsync = jest.fn()
let mockParams: Record<string, string | string[] | undefined> = {}
type CapturedProps = { state: { status: string }; aggregate: boolean; portfolioId?: number | null; onRowFiltersChange?: (filters: { type: string | null; ticker: string | null; portfolio: string | null }) => void; filterChoices?: { tickers: { value: string; label: string }[] }; onApplyFilters: (filters: Record<string, string>, options?: { all?: boolean }) => void; onAddTransaction?: (portfolioId?: number) => void; onDeleteTransaction?: (trade: { portfolioId: number; transactionId: number }) => Promise<void>; onEditTransaction?: (trade: { portfolioId: number; transactionId: number }, draft: { quantity?: string }) => Promise<void> }
let captured: CapturedProps | null = null
let mockCanWrite = true

jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: jest.fn() }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockCanWrite ? 'allowed' : 'refused', refetch: jest.fn() }) }))
jest.mock('./use-portfolio-resource', () => ({ usePortfolioResource: () => ({ state: { status: 'loading' }, isAccessTransition: false, refetch: jest.fn() }) }))
jest.mock('./use-portfolio-activity', () => ({ usePortfolioActivity: (...args: unknown[]) => mockUseActivity(...args) }))
jest.mock('./use-delete-portfolio-transaction', () => ({ useDeletePortfolioTransaction: () => ({ mutateAsync: mockDeleteMutateAsync }) }))
jest.mock('./use-edit-portfolio-transaction', () => ({ useEditPortfolioTransaction: () => ({ mutateAsync: mockEditMutateAsync }) }))
jest.mock('./portfolio-activity-screen', () => ({
  PortfolioActivityScreen: (props: CapturedProps) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    captured = props
    return <Native.Text>{props.state.status}</Native.Text>
  },
}))

const base = { data: undefined, isInvalidRequest: false, isAccessTransition: false, isInitialLoading: false, isRateLimited: false, isNotFound: false, isInvalidResponse: false, isRefreshFailure: false, isRefreshing: false, refetch: jest.fn() }

describe('PortfolioActivityRoute', () => {
  beforeEach(() => { mockParams = {}; mockCanWrite = true; mockUseActivity.mockReset(); mockReplace.mockReset(); mockDeleteMutateAsync.mockReset().mockResolvedValue(undefined); mockEditMutateAsync.mockReset().mockResolvedValue(undefined); captured = null })

  it('loads aggregate activity and serializes applied filters into the route', async () => {
    mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] } })
    const view = await render(<PortfolioActivityRoute aggregate />)
    expect(view.getByText('loaded')).toBeOnTheScreen()
    // Web opens on the last 60 days.
    const [, opening] = mockUseActivity.mock.calls[0] as [string, { fromDate: string; toDate: string }]
    expect(Object.keys(opening).sort()).toEqual(['fromDate', 'toDate'])
    expect(Math.round((Date.parse(opening.toDate) - Date.parse(opening.fromDate)) / 86_400_000)).toBe(61)
    captured?.onApplyFilters({ fromDate: '2026-07-01T00:00:00.000Z' })
    expect(mockReplace).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/portfolio/activity', params: { fromDate: '2026-07-01T00:00:00.000Z' } }))
    captured?.onApplyFilters({}, { all: true })
    expect(mockReplace).toHaveBeenLastCalledWith(expect.objectContaining({ pathname: '/portfolio/activity', params: { range: 'all' } }))
  })

  it('reads "All dates" from the route as no date bound', async () => {
    mockParams = { range: 'all' }
    mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] } })
    await render(<PortfolioActivityRoute aggregate />)
    expect(mockUseActivity).toHaveBeenCalledWith('aggregate', {}, { assetId: undefined, type: null, portfolio: undefined })
  })

  it('asks the API for selected type, asset ID and portfolio even when no rows are loaded', async () => {
    mockParams = { range: 'all' }
    mockUseActivity.mockReturnValue({ ...base, data: { transactions: [], total: 0 } })
    await render(<PortfolioActivityRoute aggregate />)
    await act(async () => { captured?.onRowFiltersChange?.({ type: 'OFFER', ticker: '8', portfolio: '3' }) })
    expect(mockUseActivity).toHaveBeenLastCalledWith('aggregate', {}, { assetId: 8, type: 'OFFER', portfolio: 3 })
  })

  it('offers sold assets from the API catalog with exchange labels for collisions', async () => {
    mockUseActivity.mockReturnValue({ ...base, data: { transactions: [], assets: [{ financialAssetKey: 8, symbol: 'SAME', exchange: 'XNAS' }, { financialAssetKey: 9, symbol: 'SAME', exchange: 'XLON' }] } });
    await render(<PortfolioActivityRoute aggregate />);
    expect(captured?.filterChoices?.tickers).toEqual([{ value: '8', label: 'SAME · XNAS' }, { value: '9', label: 'SAME · XLON' }]);
  });

  it('strictly parses per-ID routes and maps initial/cached 429 states', async () => {
    mockParams = { portfolioId: '3', range: 'all' }
    mockUseActivity.mockReturnValue({ ...base, isRateLimited: true })
    const initial = await render(<PortfolioActivityRoute aggregate={false} />)
    expect(mockUseActivity).toHaveBeenCalledWith(3, {}, { assetId: undefined, type: null, portfolio: undefined })
    expect(initial.getByText('rate-limited')).toBeOnTheScreen()
    mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] }, isRateLimited: true, isRefreshFailure: true })
    await initial.rerender(<PortfolioActivityRoute aggregate={false} />)
    expect(initial.getByText('rate-limited-cached')).toBeOnTheScreen()
  })

  it('makes malformed IDs and filters invalid without coercion', async () => {
    mockParams = { portfolioId: '03', fromDate: 'bad' }
    mockUseActivity.mockReturnValue({ ...base, isInvalidRequest: true })
    const view = await render(<PortfolioActivityRoute aggregate={false} />)
    expect(mockUseActivity).toHaveBeenCalledWith(null, null, { assetId: undefined, type: null, portfolio: undefined })
    expect(view.getByText('invalid-request')).toBeOnTheScreen()
  })

  describe('transaction deletion wiring', () => {
    it('deletes from the portfolio the trade is in, on the page of every portfolio', async () => {
      mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] } })
      await render(<PortfolioActivityRoute aggregate />)
      await captured?.onDeleteTransaction?.({ portfolioId: 9, transactionId: 41 })
      expect(mockDeleteMutateAsync).toHaveBeenCalledWith({ portfolioId: 9, transactionId: 41 })
    })

    it.each([true, false])('offers someone who can only read no add, edit or delete (aggregate %s)', async (aggregate) => {
      mockCanWrite = false
      mockParams = aggregate ? {} : { portfolioId: '3' }
      mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] } })
      await render(<PortfolioActivityRoute aggregate={aggregate} />)
      expect([captured?.onAddTransaction, captured?.onEditTransaction, captured?.onDeleteTransaction]).toEqual([undefined, undefined, undefined])
    })

    it('never offers a delete handler for an invalid portfolio id', async () => {
      mockParams = { portfolioId: '03' }
      mockUseActivity.mockReturnValue({ ...base, isInvalidRequest: true })
      await render(<PortfolioActivityRoute aggregate={false} />)
      expect(captured?.onDeleteTransaction).toBeUndefined()
    })
  })

  describe('transaction editing wiring', () => {
    it('never offers an edit handler for an invalid portfolio id', async () => {
      mockParams = { portfolioId: '03' }
      mockUseActivity.mockReturnValue({ ...base, isInvalidRequest: true })
      await render(<PortfolioActivityRoute aggregate={false} />)
      expect(captured?.onEditTransaction).toBeUndefined()
    })

    it('edits the given trade with the given draft', async () => {
      mockParams = { portfolioId: '3' }
      mockUseActivity.mockReturnValue({ ...base, data: { transactions: [] } })
      await render(<PortfolioActivityRoute aggregate={false} />)
      expect(captured?.portfolioId).toBe(3)
      await captured?.onEditTransaction?.({ portfolioId: 3, transactionId: 41 }, { quantity: '5' })
      expect(mockEditMutateAsync).toHaveBeenCalledWith({ portfolioId: 3, transactionId: 41, draft: { quantity: '5' } })
    })
  })
})
