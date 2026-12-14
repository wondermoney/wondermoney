import { act, renderHook } from '@testing-library/react-native'
import { AppState, type AppStateStatus } from 'react-native'

import { useToday } from './use-today'

// Only Date is faked: the renderer's timers stay real.
const fakeDateOnly = () => jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask', 'hrtime', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'] })

describe('useToday', () => {
  let listeners: ((state: AppStateStatus) => void)[]
  const remove = jest.fn()

  beforeEach(() => {
    listeners = []
    remove.mockClear()
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener as (state: AppStateStatus) => void)
      return { remove } as never
    })
    fakeDateOnly()
    jest.setSystemTime(new Date(2026, 10, 30, 22, 0))
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  const emit = (state: AppStateStatus) => act(() => { listeners.forEach((listener) => listener(state)) })

  it('keeps the same Date through the day, so the date-scoped keys stay put', async () => {
    const hook = await renderHook(() => useToday())
    const first = hook.result.current.today
    jest.setSystemTime(new Date(2026, 10, 30, 23, 59))
    await emit('active')
    await hook.rerender({})
    expect(hook.result.current.today).toBe(first)
    let moved = true
    await act(() => { moved = hook.result.current.refreshToday() })
    expect(moved).toBe(false)
    expect(hook.result.current.today).toBe(first)
    await hook.unmount()
  })

  it('moves to the new month when the app returns to the foreground on a later day', async () => {
    const hook = await renderHook(() => useToday())
    expect(hook.result.current.today.getMonth()).toBe(10)
    jest.setSystemTime(new Date(2026, 11, 1, 8, 0))
    await emit('background')
    expect(hook.result.current.today.getMonth()).toBe(10)
    await emit('active')
    expect(hook.result.current.today.getMonth()).toBe(11)
    expect(hook.result.current.today.getDate()).toBe(1)
    await hook.unmount()
    expect(remove).toHaveBeenCalled()
  })

  it('moves to the new day on refresh', async () => {
    const hook = await renderHook(() => useToday())
    jest.setSystemTime(new Date(2026, 11, 1, 8, 0))
    let moved = false
    await act(() => { moved = hook.result.current.refreshToday() })
    expect(moved).toBe(true)
    expect(hook.result.current.today.getMonth()).toBe(11)
    await hook.unmount()
  })
})
