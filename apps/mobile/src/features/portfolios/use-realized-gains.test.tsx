import { act, renderHook } from '@testing-library/react-native'

import { useRealizedGains } from './use-realized-gains'

type Read = { key: readonly unknown[]; path: string }
const mockReads: Read[] = []
/** The years with a sale, as the API lists them (oldest first), by member. */
let mockYears: Record<string, number[]> = {}
jest.mock('./use-portfolio-resource', () => ({
  usePortfolioResource: (queryKey: (epoch: number) => readonly unknown[], endpoint: () => { path: string }) => {
    const { path } = endpoint()
    mockReads.push({ key: queryKey(1), path })
    const member = new URL(path, 'https://example.test').searchParams.get('memberKeys') ?? 'everyone'
    return { state: { status: 'loaded', data: { byYear: (mockYears[member] ?? []).map((year) => ({ year })) } }, refetch: jest.fn() }
  },
}))

const lastYearAsked = () => new URL(mockReads.at(-1)!.path, 'https://example.test').searchParams.get('year')

describe('useRealizedGains', () => {
  beforeEach(() => { mockReads.length = 0; mockYears = { everyone: [2024, 2025, 2026], 12: [2026] } })

  it('lists the years newest first and asks for the one chosen', async () => {
    const hook = await renderHook(() => useRealizedGains(3, { enabled: true }))
    expect(hook.result.current.model.years).toEqual([2026, 2025, 2024])
    expect(hook.result.current.model.year).toBeNull()
    expect(lastYearAsked()).toBeNull()
    await act(async () => { hook.result.current.model.onSelectYear(2025) })
    expect(hook.result.current.model.year).toBe(2025)
    expect(lastYearAsked()).toBe('2025')
    // Every year still comes from the whole history, never from the chosen one.
    expect(mockReads.at(-2)!.path).not.toContain('year=')
  })

  it('goes back to every year when the chosen one has no sale any more', async () => {
    const hook = await renderHook(({ member }: { member?: string }) => useRealizedGains(null, { enabled: true, member }), { initialProps: {} as { member?: string } })
    await act(async () => { hook.result.current.model.onSelectYear(2024) })
    expect(lastYearAsked()).toBe('2024')
    await hook.rerender({ member: '12' })
    expect(hook.result.current.model.year).toBeNull()
    expect(lastYearAsked()).toBeNull()
  })
})
