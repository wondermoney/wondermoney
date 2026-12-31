import { act, renderHook } from '@testing-library/react-native'
import { AppState, type AppStateStatus } from 'react-native'

import { householdMembersModel } from '@/features/household/member-attribution'
import type { TagDto } from '@/features/tags/tags-contract'

import { customReportDateRange } from './report-date-presets'
import { useReportFilters } from './use-report-filters'

describe('useReportFilters', () => {
  it('starts with no active filters and the default date preset', async () => {
    const hook = await renderHook(() => useReportFilters())
    expect(hook.result.current.preset).toBe('last3Months')
    expect(hook.result.current.activeFilterCount).toBe(0)
    expect(hook.result.current.filters.accountKeys).toEqual([])
  })

  it('states the device time zone, the calendar its date presets are in', async () => {
    const hook = await renderHook(() => useReportFilters())
    expect(hook.result.current.filters.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })

  it('updates each field independently and reflects it in the derived filters and count', async () => {
    const hook = await renderHook(() => useReportFilters())
    await act(async () => hook.result.current.setAccountKeys(['1', '2']))
    await act(async () => hook.result.current.setCurrencyKey('EUR'))
    await act(async () => hook.result.current.setTagKeys(['5']))
    await act(async () => hook.result.current.setIncludePending(true))
    expect(hook.result.current.filters.tagKeys).toEqual(['5'])
    expect(hook.result.current.filters.accountKeys).toEqual(['1', '2'])
    expect(hook.result.current.filters.currencyKey).toBe('EUR')
    expect(hook.result.current.filters.includePending).toBe(true)
    expect(hook.result.current.activeFilterCount).toBe(4)
  })

  it('filters by nobody and nothing that is no longer in the household', async () => {
    const householdOf = (keys: readonly number[]) => householdMembersModel({
      members: keys.map((appuserKey) => ({ appuserKey, emailAddress: `${appuserKey}@example.test`, firstName: String(appuserKey), role: 'member' as const })),
      maxMembers: 6, pendingInvites: [], viewerAppuserKey: 11,
    })
    const tag = (tagKey: number): TagDto => ({ tagKey, name: String(tagKey), color: '#ef4444' })
    type Known = Parameters<typeof useReportFilters>[0]
    const hook = await renderHook((known: Known) => useReportFilters(known), { initialProps: { members: householdOf([11, 12]) } as Known })
    await act(async () => hook.result.current.setTagKeys(['5', '6']))
    await act(async () => hook.result.current.setMember(12))
    // The tags have not loaded: the choice stands.
    expect(hook.result.current.filters).toMatchObject({ memberKeys: ['12'], tagKeys: ['5', '6'] })

    await hook.rerender({ members: householdOf([11, 13]), tags: [tag(6)] })
    expect(hook.result.current.filters.tagKeys).toEqual(['6'])
    expect(hook.result.current.filters.memberKeys).toBeUndefined()
    expect(hook.result.current.activeFilterCount).toBe(1)
  })

  it('resets all fields back to empty without touching the date preset', async () => {
    const hook = await renderHook(() => useReportFilters())
    await act(async () => hook.result.current.selectPreset('allTime'))
    await act(async () => hook.result.current.setCategoryKeys(['9']))
    await act(async () => hook.result.current.setIncludeTransfers(true))
    await act(async () => hook.result.current.resetFields())
    expect(hook.result.current.activeFilterCount).toBe(0)
    expect(hook.result.current.filters.categoryKeys).toEqual([])
    expect(hook.result.current.preset).toBe('allTime')
  })

  it('requests exactly the custom range it was given', async () => {
    const hook = await renderHook(() => useReportFilters())
    const custom = customReportDateRange('2026-08-03', '2026-08-17')
    await act(async () => hook.result.current.selectPreset(custom))
    expect(hook.result.current.preset).toEqual(custom)
    expect(hook.result.current.filters.fromDate).toBe(custom.from.toISOString())
    expect(hook.result.current.filters.toDate).toBe(custom.to.toISOString())
  })

  it('keeps the custom range while the other filters change', async () => {
    const hook = await renderHook(() => useReportFilters())
    const custom = customReportDateRange('2026-08-03', '2026-08-17')
    await act(async () => hook.result.current.selectPreset(custom))
    await act(async () => hook.result.current.setAccountKeys(['1']))
    await act(async () => hook.result.current.setIncludePending(true))
    expect(hook.result.current.preset).toEqual(custom)
    expect(hook.result.current.filters.fromDate).toBe(custom.from.toISOString())
    expect(hook.result.current.filters.toDate).toBe(custom.to.toISOString())
  })

  it('updates the current-month preset after the app returns in a new month', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date(2026, 7, 31, 12))
    let onStateChange: ((state: AppStateStatus) => void) | undefined
    const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      onStateChange = listener as (state: AppStateStatus) => void
      return { remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>
    })
    try {
      const hook = await renderHook(() => useReportFilters({}, 'thisMonth'))
      expect(hook.result.current.filters.fromDate).toBe(new Date(2026, 7, 1).toISOString())

      jest.setSystemTime(new Date(2026, 8, 1, 12))
      await act(() => onStateChange?.('active'))

      expect(hook.result.current.filters.fromDate).toBe(new Date(2026, 8, 1).toISOString())
    } finally {
      subscription.mockRestore()
      jest.useRealTimers()
    }
  })
})
