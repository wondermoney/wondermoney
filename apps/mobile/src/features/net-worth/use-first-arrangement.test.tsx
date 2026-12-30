import { act, renderHook } from '@testing-library/react-native'

import { FIRST_ARRANGEMENT_LIMIT_MS, useFirstArrangement } from './use-first-arrangement'

describe('useFirstArrangement', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('waits for the answers, then stays arranged while they are asked for again', async () => {
    const view = await renderHook(({ ready }: { ready: boolean }) => useFirstArrangement(ready), { initialProps: { ready: false } })
    expect(view.result.current).toBe(false)
    await view.rerender({ ready: true })
    expect(view.result.current).toBe(true)
    await view.rerender({ ready: false })
    expect(view.result.current).toBe(true)
  })

  it('shows what there is when an answer takes too long', async () => {
    const view = await renderHook(() => useFirstArrangement(false))
    await act(async () => { jest.advanceTimersByTime(FIRST_ARRANGEMENT_LIMIT_MS - 1) })
    expect(view.result.current).toBe(false)
    await act(async () => { jest.advanceTimersByTime(1) })
    expect(view.result.current).toBe(true)
  })
})
