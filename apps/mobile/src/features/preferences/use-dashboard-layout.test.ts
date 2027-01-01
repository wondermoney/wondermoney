import { renderHook } from '@testing-library/react-native'

import { useDashboardLayout } from './use-dashboard-layout'

let mockPreferences: Record<string, unknown>
jest.mock('./use-user-preferences', () => ({
  useUserPreferences: () => mockPreferences,
  useUpdateUserPreferences: () => ({ isPending: false, error: null }),
}))

it.each([
  ['the first read failed', undefined, true],
  ['only a refresh failed', {}, false],
])('says the layout could not be read when %s: %s', async (_when, data, failed) => {
  mockPreferences = { data, isError: true, isFetched: true, isPending: false, refetch: jest.fn() }
  const { result } = await renderHook(() => useDashboardLayout())
  expect(result.current).toMatchObject({ isLoadError: failed, isRefreshError: !failed })
})

it.each([
  ['a first read', undefined, false],
  ['a refresh', {}, true],
])('says whether an arrangement is being read again during %s', async (_when, data, refreshing) => {
  mockPreferences = { data, isError: false, isFetched: true, isFetching: true, refetch: jest.fn() }
  const { result } = await renderHook(() => useDashboardLayout())
  expect(result.current.isRefreshing).toBe(refreshing)
})
