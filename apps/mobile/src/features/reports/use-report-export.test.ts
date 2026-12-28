import { act, renderHook } from '@testing-library/react-native'

import { ApiError } from '@/lib/api/errors'
import { hasAnythingFailed, resetFailures } from '@/lib/rating/run-failures'

import { useReportExport } from './use-report-export'

const mockReadRaw = jest.fn()
const mockBlockAccess = jest.fn()
const mockUseProductRuntime = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => mockUseProductRuntime() }))

const mockShareReportCsv = jest.fn()
jest.mock('./report-csv-export', () => ({ shareReportCsv: (...args: unknown[]) => mockShareReportCsv(...args) }))

const filters = { fromDate: '2026-05-01T00:00:00.000Z', toDate: '2026-08-01T00:00:00.000Z' }

describe('useReportExport', () => {
  beforeEach(() => {
    resetFailures()
    mockReadRaw.mockReset().mockResolvedValue('month,net\n2026-08,500')
    mockShareReportCsv.mockReset().mockResolvedValue(undefined)
    mockBlockAccess.mockClear()
    mockUseProductRuntime.mockReturnValue({ runtime: { apiClient: { readRaw: mockReadRaw } }, blockAccess: mockBlockAccess })
  })

  it('starts idle', async () => {
    const hook = await renderHook(() => useReportExport('cashflow', filters))
    expect(hook.result.current.state).toEqual({ status: 'idle' })
  })

  it('fetches the CSV via readRaw and shares it, ending idle again on success', async () => {
    const hook = await renderHook(() => useReportExport('cashflow', filters))
    await act(async () => { await hook.result.current.exportCsv() })
    expect(mockReadRaw).toHaveBeenCalledWith(expect.objectContaining({ method: 'GET', path: expect.stringContaining('/v1/reports/cashflow.csv?') }))
    expect(mockShareReportCsv).toHaveBeenCalledWith('month,net\n2026-08,500', expect.stringMatching(/^cashflow-\d{4}-\d{2}-\d{2}\.csv$/))
    expect(hook.result.current.state).toEqual({ status: 'idle' })
  })

  it('opens one share sheet when export is tapped twice before the button rerenders', async () => {
    const hook = await renderHook(() => useReportExport('cashflow', filters))

    await act(async () => { await Promise.all([hook.result.current.exportCsv(), hook.result.current.exportCsv()]) })

    expect(mockReadRaw).toHaveBeenCalledTimes(1)
    expect(mockShareReportCsv).toHaveBeenCalledTimes(1)
    await act(async () => { await hook.result.current.exportCsv() })
    expect(mockShareReportCsv).toHaveBeenCalledTimes(2)
  })

  it('names the CSV for the local day when the user exports after midnight', async () => {
    jest.useFakeTimers()
    try {
      jest.setSystemTime(new Date(2026, 7, 11, 23, 58))
      const hook = await renderHook(() => useReportExport('cashflow', filters))
      jest.setSystemTime(new Date(2026, 7, 12, 0, 2))
      await act(async () => { await hook.result.current.exportCsv() })
      expect(mockShareReportCsv).toHaveBeenCalledWith(expect.any(String), 'cashflow-2026-08-12.csv')
    } finally {
      jest.useRealTimers()
    }
  })

  it('surfaces an error state without throwing when the fetch fails', async () => {
    mockReadRaw.mockRejectedValue(new Error('network'))
    const hook = await renderHook(() => useReportExport('sankey', filters))
    await act(async () => { await hook.result.current.exportCsv() })
    expect(hook.result.current.state).toEqual({ status: 'error' })
    expect(hasAnythingFailed()).toBe(true)
    expect(mockShareReportCsv).not.toHaveBeenCalled()
  })

  it('surfaces an error state when sharing fails after a successful fetch', async () => {
    mockShareReportCsv.mockRejectedValue(new Error('share unavailable'))
    const hook = await renderHook(() => useReportExport('budget-vs-actual', filters))
    await act(async () => { await hook.result.current.exportCsv() })
    expect(hook.result.current.state).toEqual({ status: 'error' })
  })

  it('starts the account verification flow when the CSV request requires MFA', async () => {
    mockReadRaw.mockRejectedValue(new ApiError('mfa-required', 401))
    const hook = await renderHook(() => useReportExport('cashflow', filters))
    await act(async () => { await hook.result.current.exportCsv() })
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    expect(mockShareReportCsv).not.toHaveBeenCalled()
  })
})
