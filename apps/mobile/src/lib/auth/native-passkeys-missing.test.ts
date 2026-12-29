const mockNativeModule = jest.fn((_name: string) => null)
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => mockNativeModule(name) }))
const mockLoad = jest.fn(() => { throw new Error("Cannot find native module 'ReactNativePasskeys'") })
jest.mock('react-native-passkeys', () => mockLoad())

// eslint-disable-next-line import/first
import { nativePasskeyAuthenticator } from './native-passkeys'

describe('nativePasskeyAuthenticator without the native module', () => {
  // Metro reports an error thrown while a module loads as fatal, so catching it would be too late.
  it('reports passkeys as unsupported and never loads the package (Expo Go, an old dev client)', async () => {
    expect(nativePasskeyAuthenticator.isSupported()).toBe(false)
    await expect(nativePasskeyAuthenticator.get({})).rejects.toThrow('NotSupported')
    expect(mockNativeModule.mock.calls).toEqual([['ReactNativePasskeys']])
    expect(mockLoad).not.toHaveBeenCalled()
  })
})
