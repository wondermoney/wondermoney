import {
  forgetRatingProgress,
  RATING_PROGRESS_KEY,
  RATING_REQUEST_KEY,
  readRatingProgress,
  readRatingRequest,
  rememberImportedData,
  rememberOpenedDay,
  rememberRatingRequest,
} from './rating-record'

const mockStore = new Map<string, string>()
let mockBroken = false
jest.mock('expo-secure-store', () => {
  const guard = () => { if (mockBroken) throw new Error('keychain') }
  return {
    getItem: (key: string) => { guard(); return mockStore.get(key) ?? null },
    setItem: (key: string, value: string) => { guard(); mockStore.set(key, value) },
    deleteItemAsync: async (key: string) => { guard(); mockStore.delete(key) },
  }
})

const day = (date: number, hour = 12) => new Date(2026, 11, date, hour)

beforeEach(() => {
  mockStore.clear()
  mockBroken = false
})

describe('the opened days', () => {
  it('counts each day once, on the phone\'s calendar', () => {
    rememberOpenedDay(day(1, 9))
    rememberOpenedDay(day(1, 23))
    expect(readRatingProgress().openedDays).toBe(1)
    rememberOpenedDay(day(2, 0))
    expect(readRatingProgress().openedDays).toBe(2)
  })

  it('does not need the days to follow each other, and stops at three without keeping a date', () => {
    for (const date of [1, 9, 20, 21, 22]) rememberOpenedDay(day(date))
    expect(mockStore.get(RATING_PROGRESS_KEY)).toBe('{"days":3}')
  })

  it('keeps nothing but the count, the last day and whether an import brought data', () => {
    rememberOpenedDay(day(1))
    rememberImportedData()
    rememberOpenedDay(day(2))
    expect(JSON.parse(mockStore.get(RATING_PROGRESS_KEY)!)).toEqual({ days: 2, lastDay: '2026-12-02', imported: true })
    rememberOpenedDay(day(3))
    expect(readRatingProgress()).toEqual({ openedDays: 3, imported: true })
  })
})

describe('signing out', () => {
  it('clears the person\'s progress and keeps this phone\'s last request', async () => {
    rememberOpenedDay(day(1))
    rememberImportedData()
    rememberRatingRequest('1.2.0', day(1))
    forgetRatingProgress()
    await Promise.resolve()
    expect(readRatingProgress()).toEqual({ openedDays: 0, imported: false })
    expect(readRatingRequest()).toEqual({ version: '1.2.0', day: '2026-12-01' })
    expect([...mockStore.keys()]).toEqual([RATING_REQUEST_KEY])
  })
})

describe('a store that does not work', () => {
  it('reads no progress, but never "nobody was asked"', () => {
    mockBroken = true
    expect(() => { rememberOpenedDay(day(1)); rememberImportedData(); forgetRatingProgress() }).not.toThrow()
    expect(readRatingProgress()).toEqual({ openedDays: 0, imported: false })
    expect(readRatingRequest()).toBe('unreadable')
    expect(rememberRatingRequest('1.2.0', day(1))).toBe(false)
  })

  it('reads a damaged value the same way', () => {
    mockStore.set(RATING_PROGRESS_KEY, 'nonsense')
    mockStore.set(RATING_REQUEST_KEY, '{"version":1}')
    expect(readRatingProgress().openedDays).toBe(0)
    expect(readRatingRequest()).toBe('unreadable')
  })
})
