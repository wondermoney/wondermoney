import { nativeStoreReview } from './store-review'

const mockModule = { isAvailableAsync: jest.fn(), requestReview: jest.fn() }
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => (name === 'ExpoStoreReview' ? {} : null) }))
jest.mock('expo-store-review', () => mockModule)

beforeEach(() => {
  mockModule.isAvailableAsync.mockReset().mockResolvedValue(true)
  mockModule.requestReview.mockReset().mockResolvedValue(undefined)
})

describe('nativeStoreReview', () => {
  it('asks the system for its own prompt', async () => {
    expect(await nativeStoreReview.isAvailable()).toBe(true)
    await nativeStoreReview.request()
    expect(mockModule.requestReview).toHaveBeenCalledTimes(1)
  })

  it('has none in a TestFlight build, or on a phone without the Play Store', async () => {
    mockModule.isAvailableAsync.mockResolvedValue(false)
    expect(await nativeStoreReview.isAvailable()).toBe(false)
  })

  it('keeps quiet when the store refuses the request', async () => {
    mockModule.isAvailableAsync.mockRejectedValue(new Error('store'))
    mockModule.requestReview.mockRejectedValue(new Error('store'))
    expect(await nativeStoreReview.isAvailable()).toBe(false)
    await expect(nativeStoreReview.request()).resolves.toBeUndefined()
  })
})
