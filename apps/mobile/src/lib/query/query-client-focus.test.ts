import { focusManager } from '@tanstack/react-query'
import { AppState } from 'react-native'

import { coverApp } from '@/lib/security/app-cover'

import { wireQueryClientToDeviceState } from './query-client'

it('pauses queries while the app lock covers the page, as in the background', () => {
  let change: (state: 'active' | 'inactive' | 'background') => void = () => undefined
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: typeof change) => {
    change = listener
    return { remove: () => undefined }
  }) as never)
  const stop = wireQueryClientToDeviceState()

  change('background')
  const uncover = coverApp()
  change('active')
  expect(focusManager.isFocused()).toBe(false)
  uncover()
  expect(focusManager.isFocused()).toBe(true)

  // Face ID answers before iOS says the app is active again.
  change('inactive')
  const uncoverAgain = coverApp()
  uncoverAgain()
  expect(focusManager.isFocused()).toBe(false)
  change('active')
  expect(focusManager.isFocused()).toBe(true)
  stop()
  focusManager.setFocused(undefined)
})
