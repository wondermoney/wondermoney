import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { DeviceEventEmitter, Keyboard, ScrollView, View } from 'react-native'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { FormScrollView } from './form-scroll-view'

/**
 * A calendar opened low in a form with the keyboard up, in keyboard-controller's own
 * KeyboardAwareScrollView: its handlers run here as iOS calls them, and the page stands where the
 * last scroll put it. The module, its hooks and the native views are stand-ins.
 */
type Move = { height: number; target: number; duration: number; progress: number }
const mockPage = {
  offset: { value: 0 },
  layout: { value: { width: 390, height: 600 } },
  size: { value: { width: 390, height: 900 } },
  handlers: null as null | Record<'onStart' | 'onMove' | 'onEnd', (event: Move) => void>,
}

jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react')
  const linear = (x: number, [a, b]: number[], [from, to]: number[]) => (a === b ? to : from + ((x - a) / (b - a)) * (to - from))
  return {
    ...jest.requireActual('react-native-reanimated/mock'),
    interpolate: linear,
    scrollTo: (_ref: unknown, _x: number, y: number) => { mockPage.offset.value = y },
    useSharedValue: (init: unknown) => useRef({ value: init }).current,
  }
})
jest.mock('react-native-keyboard-controller/src/bindings', () => ({
  KeyboardControllerNative: { viewPositionInWindow: async () => ({ x: 0, y: 0, width: 390, height: 600 }) },
}))
jest.mock('react-native-keyboard-controller/src/hooks', () => ({
  useFocusedInputHandler: () => {},
  useKeyboardHandler: (handlers: typeof mockPage.handlers) => { mockPage.handlers = handlers },
  useReanimatedFocusedInput: () => ({ input: { value: null }, update: async () => {} }),
  useWindowDimensions: () => ({ width: 390, height: 800 }),
}))
jest.mock('react-native-keyboard-controller/src/utils/findNodeHandle', () => ({ findNodeHandle: () => 1 }))
jest.mock('react-native-keyboard-controller/src/components/hooks/useScrollState', () => ({ __esModule: true, default: () => mockPage }))
jest.mock('react-native-keyboard-controller/src/components/ScrollViewWithBottomPadding', () => ({
  __esModule: true,
  default: jest.requireActual('react-native').ScrollView,
}))
jest.mock('react-native-keyboard-controller', () => ({
  ...jest.requireActual('react-native-keyboard-controller/jest'),
  KeyboardAwareScrollView: jest.requireActual('react-native-keyboard-controller/src/components/KeyboardAwareScrollView').default,
}))
jest.mock('@expo/ui/community/datetime-picker', () => {
  const { View: MockView } = jest.requireActual('react-native')
  return { DateTimePicker: () => <MockView testID="native-calendar" /> }
})

// Tests get the typed date (`usesNativePicker`), decided when the module loads; these want the calendar.
const { DateField } = (() => {
  const environment = jest.replaceProperty(process.env, 'NODE_ENV', 'development')
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = require('./date-field') as typeof import('./date-field')
  environment.restore()
  return loaded
})()

const KEYBOARD = 300
const CALENDAR = { y: 850, height: 400 }
const move = (on: 'onStart' | 'onMove' | 'onEnd', height: number) =>
  act(async () => { mockPage.handlers?.[on]({ height, target: height > 0 ? 7 : -1, duration: 250, progress: height / KEYBOARD }) })

it('ends with the calendar in view, though the library moves the page once more after iOS says the keyboard is gone', async () => {
  const ended: (() => void)[] = []
  jest.spyOn(KeyboardEvents, 'addListener').mockImplementation(((name: string, listener: () => void) => {
    if (name === 'keyboardDidHide') ended.push(listener)
    return { remove: () => {} }
  }) as never)
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
  jest.spyOn(KeyboardController, 'isVisible').mockReturnValue(true)
  const scroll = ScrollView.prototype as unknown as { getInnerViewRef: () => object; scrollTo: (to: { y: number }) => void }
  jest.spyOn(scroll, 'getInnerViewRef').mockReturnValue({})
  jest.spyOn(scroll, 'scrollTo').mockImplementation(({ y }) => { mockPage.offset.value = y })
  jest.spyOn(View.prototype as unknown as { measureLayout: (...args: unknown[]) => void }, 'measureLayout')
    .mockImplementation((_content, onSuccess) => (onSuccess as (...at: number[]) => void)(0, CALENDAR.y, 390, CALENDAR.height))

  const i18n = await initMobileI18n('en')
  await render(
    <I18nextProvider i18n={i18n}>
      <FormScrollView testID="form"><DateField label="Date" onChange={() => {}} testID="date" value="2026-12-31" /></FormScrollView>
    </I18nextProvider>,
  )
  await fireEvent(screen.getByTestId('form'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } })

  // The keyboard is up, and the page is scrolled to its end, into the room the keyboard adds.
  await move('onStart', KEYBOARD)
  await move('onEnd', KEYBOARD)
  mockPage.offset.value = 900 + KEYBOARD - 600

  await fireEvent.press(screen.getByTestId('date-trigger'))
  await move('onStart', 0)
  await fireEvent(screen.getByTestId('native-calendar').parent!, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 350 } } })
  await move('onMove', KEYBOARD / 2)
  expect(mockPage.offset.value).toBe(450)

  // iOS is done before the library, which then sets the page to the end it had without the calendar.
  await act(async () => { DeviceEventEmitter.emit('keyboardDidHide', {}) })
  await move('onEnd', 0)
  expect(mockPage.offset.value).toBe(300)
  await act(async () => { ended.forEach((listener) => listener()) })

  expect(mockPage.offset.value).toBe(CALENDAR.y + CALENDAR.height + themeTokens.spacing[4] - 600)
})
