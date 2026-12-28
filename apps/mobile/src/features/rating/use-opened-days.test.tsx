import { act, renderHook } from '@testing-library/react-native'
import { AppState, type AppStateStatus } from 'react-native'

import { readRatingProgress } from '@/lib/rating/rating-record'

import { useOpenedDays } from './use-opened-days'

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItem: (key: string) => mockStore.get(key) ?? null,
  setItem: (key: string, value: string) => { mockStore.set(key, value) },
}))

let goTo: (state: AppStateStatus) => void = () => undefined

beforeEach(() => {
  mockStore.clear()
  jest.useFakeTimers({ now: new Date(2026, 11, 1, 12) })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    goTo = listener as typeof goTo
    return { remove: () => { goTo = () => undefined } } as never
  })
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

it('counts the day the app opens, and each day it comes back to the front', async () => {
  await renderHook(() => useOpenedDays(true))
  expect(readRatingProgress().openedDays).toBe(1)
  jest.setSystemTime(new Date(2026, 11, 2, 12))
  await act(() => goTo('background'))
  expect(readRatingProgress().openedDays).toBe(1)
  await act(() => goTo('active'))
  expect(readRatingProgress().openedDays).toBe(2)
})

it('counts nothing in the demo or before the account is known', async () => {
  await renderHook(() => useOpenedDays(false))
  await act(() => goTo('active'))
  expect(mockStore.size).toBe(0)
})
