import { renderHook } from '@testing-library/react-native'

import { useDividendsAvailable } from './use-dividends-available'

let mockFeatures: { marketData: boolean; marketDataCapabilities?: string[] }
jest.mock('@/lib/server/use-instance', () => ({ useFeature: (select: (features: unknown) => boolean) => select(mockFeatures) }))

it.each([
  [{ marketData: true, marketDataCapabilities: ['quote', 'dividends'] }, true],
  [{ marketData: true, marketDataCapabilities: ['quote'] }, false],
  [{ marketData: false, marketDataCapabilities: [] }, false],
  // An older server says only whether it has market data.
  [{ marketData: true }, true],
  [{ marketData: false }, false],
])('%j', async (features, expected) => {
  mockFeatures = features
  expect((await renderHook(useDividendsAvailable)).result.current).toBe(expected)
})
