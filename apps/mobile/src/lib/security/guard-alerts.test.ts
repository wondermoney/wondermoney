import { act, renderHook } from '@testing-library/react-native'
import { AccessibilityInfo, Alert, type AlertButton, type AlertOptions } from 'react-native'

import { coverApp, pageGone, runWaiting } from './app-cover'
import { guardAlertsWhileLocked, useOpenAlerts } from './guard-alerts'

type Shown = { title?: string | null; message?: string | null; buttons: AlertButton[]; options?: AlertOptions }
const shown: Shown[] = []
const said: string[] = []
let uncover: (() => void) | null = null

Alert.alert = (title, message, buttons, options) => { shown.push({ title, message, buttons: [...(buttons ?? [])], options }) }
AccessibilityInfo.announceForAccessibility = (message) => { said.push(message) }
guardAlertsWhileLocked()

const lock = () => act(() => { uncover = coverApp() })
const unlock = () => act(() => { uncover?.(); uncover = null; runWaiting() })
const press = (button: AlertButton) => act(() => { button.onPress?.() })

beforeEach(() => { shown.length = 0; said.length = 0 })

it('shows an alert at once while the app is open, and passes the answer on', async () => {
  const onPress = jest.fn()
  const { result } = await renderHook(() => useOpenAlerts())
  await act(() => Alert.alert('Delete?', 'For good.', [{ text: 'Delete', style: 'destructive', onPress }]))
  expect(shown).toMatchObject([{ title: 'Delete?', message: 'For good.', buttons: [{ text: 'Delete', style: 'destructive' }] }])
  expect(result.current).toBe(1)

  await press(shown[0].buttons[0])
  expect(onPress).toHaveBeenCalledTimes(1)
  expect(result.current).toBe(0)
})

it('knows when an alert without buttons of its own was closed', async () => {
  const { result } = await renderHook(() => useOpenAlerts())
  await act(() => Alert.alert('Saved'))
  // No text: the system writes its own "OK".
  expect(shown[0].buttons).toEqual([{ onPress: expect.any(Function) }])
  await press(shown[0].buttons[0])
  expect(result.current).toBe(0)
})

it('keeps an alert that comes up while the app is locked until the unlock', async () => {
  await lock()
  Alert.alert('Could not save')
  expect(shown).toEqual([])
  await unlock()
  expect(shown).toMatchObject([{ title: 'Could not save' }])
  await press(shown[0].buttons[0])
})

it('asks again after the unlock when an open alert was answered while the app was locked', async () => {
  const onPress = jest.fn()
  Alert.alert('Delete?', undefined, [{ text: 'Delete', onPress }])
  await lock()
  await press(shown[0].buttons[0])
  expect(onPress).not.toHaveBeenCalled()
  expect(shown).toHaveLength(1)

  await unlock()
  expect(shown).toHaveLength(2)
  await press(shown[1].buttons[0])
  expect(onPress).toHaveBeenCalledTimes(1)
})

it('forgets a waiting alert when the page behind it is gone', async () => {
  await lock()
  Alert.alert('Could not save')
  pageGone()
  await unlock()
  expect(shown).toEqual([])
})

it('reads nothing of the page out while the app is locked', async () => {
  await lock()
  AccessibilityInfo.announceForAccessibility('Tag deleted')
  await unlock()
  expect(said).toEqual([])
  AccessibilityInfo.announceForAccessibility('Tag deleted')
  expect(said).toEqual(['Tag deleted'])
})

it('ignores the answer to an alert whose page went away while the app was locked', async () => {
  const onPress = jest.fn()
  Alert.alert('Delete?', undefined, [{ text: 'Delete', onPress }])
  await lock()
  pageGone()
  await unlock()
  await press(shown[0].buttons[0])
  expect(onPress).not.toHaveBeenCalled()
  expect(shown).toHaveLength(1)

  // The next page's own alerts work.
  Alert.alert('Sign in again', undefined, [{ text: 'OK', onPress }])
  await press(shown[1].buttons[0])
  expect(onPress).toHaveBeenCalledTimes(1)
})
