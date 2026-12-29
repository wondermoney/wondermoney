import { Platform } from 'react-native'

import { nativeStoreReview } from './store-review'

const mockNativeModule = jest.fn((_name: string) => null)
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => mockNativeModule(name) }))
const mockLoad = jest.fn(() => { throw new Error("Cannot find native module 'ExpoStoreReview'") })
jest.mock('expo-store-review', () => mockLoad())

const os = Platform.OS
const setPlatform = (value: string) => Object.defineProperty(Platform, 'OS', { configurable: true, value })
afterEach(() => setPlatform(os))

// In this order: the module is looked up once in a run of the app.
describe('nativeStoreReview without the native module', () => {
  it('looks for nothing when the file is imported', () => {
    expect(mockNativeModule).not.toHaveBeenCalled()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('has no prompt on the web, and does not look for the module there', async () => {
    setPlatform('web')
    expect(await nativeStoreReview.isAvailable()).toBe(false)
    await expect(nativeStoreReview.request()).resolves.toBeUndefined()
    expect(mockNativeModule).not.toHaveBeenCalled()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  // Metro reports an error thrown while a module loads as fatal, so catching it would be too late.
  it('has no prompt in an older dev build, and never loads the package there', async () => {
    expect(await nativeStoreReview.isAvailable()).toBe(false)
    await expect(nativeStoreReview.request()).resolves.toBeUndefined()
    expect(mockNativeModule.mock.calls).toEqual([['ExpoStoreReview']])
    expect(mockLoad).not.toHaveBeenCalled()
  })
})
