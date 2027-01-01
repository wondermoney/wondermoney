import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, DeviceEventEmitter, Keyboard, ScrollView, View } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { FormScrollView } from './form-scroll-view'
import { Sheet } from './sheet'

jest.mock('@expo/ui/community/datetime-picker', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View: MockView } = require('react-native')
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

const MARGIN = themeTokens.spacing[4]
const VIEWPORT = 600
const CALENDAR = 400

const layoutEvent = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } })
const form = (children: ReactNode) => <FormScrollView testID="scroll">{children}</FormScrollView>
const sheet = (children: ReactNode) => <Sheet onClose={() => {}} testID="panel" title="Range" visible>{children}</Sheet>

describe.each([['a form', form], ['a sheet', sheet]])('a calendar opened in %s', (_, around) => {
  let scrollTo: jest.SpyInstance
  /** Where the calendar with its Done button sits in the scrolled content. */
  let place: { y: number; height: number }

  beforeEach(() => {
    jest.useFakeTimers()
    place = { y: 700, height: CALENDAR }
    scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (options: object) => void }, 'scrollTo').mockImplementation(() => {})
    scrollTo.mockClear()
    jest.spyOn(ScrollView.prototype as unknown as { getInnerViewRef: () => object }, 'getInnerViewRef').mockReturnValue({})
    jest.spyOn(View.prototype as unknown as { measureLayout: (...args: unknown[]) => void }, 'measureLayout')
      .mockImplementation((_content, onSuccess) => (onSuccess as (...at: number[]) => void)(0, place.y, 390, place.height))
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false)
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  const scroller = () => {
    let node = screen.getByTestId('date').parent
    while (node && !node.props.onScroll) node = node.parent
    if (!node) throw new Error('No scroll view around the date')
    return node
  }
  const grow = (height: number) => fireEvent(screen.getByTestId('native-calendar').parent!, 'layout', layoutEvent(height))
  const settle = () => act(async () => { await Promise.resolve() })

  /** Opens the calendar with the page scrolled to `offset`, and gives it its height. */
  const open = async (offset = 0) => {
    const i18n = await initMobileI18n('en')
    await render(<I18nextProvider i18n={i18n}>{around(<DateField label="Date" onChange={() => {}} testID="date" value="2026-12-31" />)}</I18nextProvider>)
    await fireEvent(scroller(), 'layout', layoutEvent(VIEWPORT))
    await fireEvent(scroller(), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: offset } } })
    await fireEvent.press(screen.getByTestId('date-trigger'))
    await grow(0)
    expect(scrollTo).not.toHaveBeenCalled()
    await grow(CALENDAR - 50)
    await settle()
  }

  it('scrolls until its end is in view', async () => {
    await open()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenCalledWith({ y: 700 + CALENDAR + MARGIN - VIEWPORT, animated: true })
  })

  it('leaves the page alone when it is in view already', async () => {
    place = { y: 100, height: CALENDAR }
    await open()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('starts at the top of a calendar taller than the page', async () => {
    place = { y: 700, height: 650 }
    await open()
    expect(scrollTo).toHaveBeenCalledWith({ y: 700 - MARGIN, animated: true })
  })

  it('jumps with reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true)
    await open()
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ animated: false }))
  })

  it('waits for the keyboard to have left, and measures the page as it is then', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    await open(500)
    expect(scrollTo).not.toHaveBeenCalled()

    // The form slides back down as the keyboard leaves.
    await fireEvent(scroller(), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: 200 } } })
    await act(async () => { DeviceEventEmitter.emit('keyboardWillHide', {}) })
    expect(scrollTo).not.toHaveBeenCalled()
    await act(async () => { DeviceEventEmitter.emit('keyboardDidHide', {}) })
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(scrollTo).toHaveBeenCalledWith({ y: 700 + CALENDAR + MARGIN - VIEWPORT, animated: true })
  })

  it('doesn’t wait forever for a keyboard that never says it left', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    await open()
    await act(async () => { jest.advanceTimersByTime(1000) })
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('stays put once touched, when another month takes another height', async () => {
    await open()
    await fireEvent(screen.getByTestId('native-calendar'), 'touchStart')
    await grow(CALENDAR)
    await settle()
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('scrolls nothing when it is closed before the keyboard has left', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    await open()
    await fireEvent.press(screen.getByTestId('date-trigger'))
    await act(async () => {
      DeviceEventEmitter.emit('keyboardDidHide', {})
      jest.advanceTimersByTime(1000)
    })
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

it('hands a form’s own ref and scroll events on', async () => {
  const ref = { current: null as null | object }
  const onLayout = jest.fn()
  const onScroll = jest.fn()
  await render(<FormScrollView onLayout={onLayout} onScroll={onScroll} ref={ref as never} testID="scroll"><View /></FormScrollView>)
  await fireEvent(screen.getByTestId('scroll'), 'layout', layoutEvent(VIEWPORT))
  await fireEvent(screen.getByTestId('scroll'), 'scroll', { nativeEvent: { contentOffset: { x: 0, y: 10 } } })
  expect(ref.current).toHaveProperty('scrollTo')
  expect(onLayout).toHaveBeenCalledTimes(1)
  expect(onScroll).toHaveBeenCalledTimes(1)
})
