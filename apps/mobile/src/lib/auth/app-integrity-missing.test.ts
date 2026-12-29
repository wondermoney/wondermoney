import { Platform } from 'react-native'

import { nativeAppIntegrity } from './app-integrity'

const mockNativeModule = jest.fn((_name: string) => null)
jest.mock('expo', () => ({ requireOptionalNativeModule: (name: string) => mockNativeModule(name) }))
const mockLoad = jest.fn(() => { throw new Error("Cannot find native module 'ExpoAppIntegrity'") })
jest.mock('@expo/app-integrity', () => mockLoad())

const os = Platform.OS
afterEach(() => Object.defineProperty(Platform, 'OS', { configurable: true, value: os }))

describe('nativeAppIntegrity without the native module', () => {
  // Metro reports an error thrown while a module loads as fatal, so catching it would be too late.
  it('reports attestation as unsupported and never loads the package (Expo Go, an old dev client)', () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' })
    const port = nativeAppIntegrity()
    expect(port?.platform === 'ios' && port.isSupported()).toBe(false)
    expect(mockNativeModule.mock.calls).toEqual([['ExpoAppIntegrity']])
    expect(mockLoad).not.toHaveBeenCalled()
  })
})
