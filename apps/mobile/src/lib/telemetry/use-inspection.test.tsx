import { act, renderHook } from '@testing-library/react-native'
import { AppState, type ViewInstance } from 'react-native'

import { useInspection, useInspectionViewport } from './use-inspection'

const mockCapture = jest.fn()
const mockSession = { runtime: { epochId: 1 }, routeState: { status: 'authenticated' }, joinScope: '' }
const mockService = { enabled: true, available: true, distinctId: 'reader' as string | null }
let mockFocused = true
let mockInstalled = true
let mockConsent = true

jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useOptionalProductRuntime: () => mockSession }))
jest.mock('@/features/preferences/use-service-analytics', () => ({ serviceAnalyticsQueryKey: (epoch: number) => [epoch] }))
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: mockService, isSuccess: true }) }))
jest.mock('./telemetry-preference', () => ({ useDeviceTelemetryPreferences: () => ({ analytics: mockConsent }) }))
jest.mock('./analytics', () => ({
  captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args),
  isAnalyticsInstalled: () => mockInstalled,
}))

const initial = AppState.currentState
beforeEach(() => {
  AppState.currentState = 'active'
  mockFocused = mockInstalled = mockConsent = true
  mockService.enabled = mockService.available = true
  mockService.distinctId = 'reader'
  mockSession.joinScope = ''
  mockCapture.mockClear()
})
afterEach(() => { AppState.currentState = initial })

const actions = () => mockCapture.mock.calls.map(([, event]) => event.action)
const renderReview = () => renderHook(() => useInspection('forecast_shortfall', undefined, true))

it('requires a visible action inside the scroll viewport while active', async () => {
  const { result } = await renderHook(useInspectionViewport)
  const viewport = result.current
  let top = 500
  const rect = (y: number, height: number) => ({ top: y, height, bottom: y + height, left: 0, right: 100, width: 100 })
  viewport.scroll.ref.current = { getBoundingClientRect: () => rect(100, 400) } as never
  const row = { getBoundingClientRect: () => rect(top, 44) } as unknown as ViewInstance
  viewport.watch(row, mockCapture)
  viewport.scroll.onScroll()
  top = 200
  AppState.currentState = 'background'
  viewport.scroll.onScroll()
  expect(mockCapture).not.toHaveBeenCalled()
  AppState.currentState = 'active'
  viewport.scroll.onLayout()
  viewport.scroll.onScroll()
  expect(mockCapture).toHaveBeenCalledTimes(1)
})

it('cancels the outstanding presentation on blur, re-entry or a runtime switch', async () => {
  const view = await renderReview()
  await act(async () => view.result.current.request())
  mockFocused = false
  await view.rerender({})
  mockFocused = true
  await view.rerender({})
  view.result.current.onShow()
  expect(actions()).toEqual(['shown', 'clicked'])
  await act(async () => view.result.current.request())
  mockSession.runtime.epochId++
  await view.rerender({})
  view.result.current.onShow()
  expect(actions()).toEqual(['shown', 'clicked', 'clicked'])
  await act(async () => view.result.current.request())
  view.result.current.onShow()
  expect(actions()).toEqual(['shown', 'clicked', 'clicked', 'shown', 'clicked', 'completed'])
})

it.each<[string, () => void]>([
  ['background', () => { AppState.currentState = 'background' }],
  ['another screen', () => { mockFocused = false }],
  ['changing household', () => { mockSession.joinScope = 'joining' }],
  ['device off', () => { mockConsent = false }],
  ['service objection', () => { mockService.enabled = false }],
  ['demo', () => { mockService.distinctId = null }],
  ['no service', () => { mockService.available = false }],
  ['custom server', () => { mockInstalled = false }],
])('leaves inspection silent with %s', async (_, disable) => {
  disable()
  const { result } = await renderReview()
  result.current.request()
  result.current.onShow()
  result.current.dismiss()
  expect(mockCapture).not.toHaveBeenCalled()
})
