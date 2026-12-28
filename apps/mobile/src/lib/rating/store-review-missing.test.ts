import { Platform } from 'react-native'

import { nativeStoreReview } from './store-review'

const mockLoad = jest.fn(() => { throw new Error("Cannot find native module 'ExpoStoreReview'") })
jest.mock('expo-store-review', () => mockLoad())

const os = Platform.OS
const setPlatform = (value: string) => Object.defineProperty(Platform, 'OS', { configurable: true, value })
afterEach(() => setPlatform(os))

// In this order: the module is looked up once in a run of the app.
describe('nativeStoreReview without the native module', () => {
  it('loads nothing when the file is imported', () => {
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('has no prompt on the web, and does not look for the module there', async () => {
    setPlatform('web')
    expect(await nativeStoreReview.isAvailable()).toBe(false)
    await expect(nativeStoreReview.request()).resolves.toBeUndefined()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('has no prompt in an older dev build, and does not crash', async () => {
    expect(await nativeStoreReview.isAvailable()).toBe(false)
    await expect(nativeStoreReview.request()).resolves.toBeUndefined()
    expect(mockLoad).toHaveBeenCalledTimes(1)
  })
})
