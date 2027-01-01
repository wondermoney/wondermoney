import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { AccessibilityInfo, Dimensions, ScrollView, Text, TextInput } from 'react-native'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

import { FormScrollView } from '@/components/ui/form-scroll-view'
import { themeTokens } from '@/theme/tokens'

import { FormNotice } from './form-field'

const MARGIN = themeTokens.spacing[4]
const KEYBOARD = 300
// The page ends 50pt above the window's bottom edge, over a tab bar.
const WINDOW = 750
const PAGE = { y: 100, height: 600 }
const TEXT = 'The amount can be at most 30'

describe('a message that appears in a form', () => {
  let scrollTo: jest.SpyInstance
  /** Where the message sits in the scrolled content. */
  let place: { y: number; height: number }
  let hidden: Set<() => void>

  beforeEach(() => {
    jest.useFakeTimers()
    place = { y: 650, height: 50 }
    hidden = new Set()
    jest.spyOn(KeyboardEvents, 'addListener').mockImplementation(((name: string, listener: () => void) => {
      if (name === 'keyboardDidHide') hidden.add(listener)
      return { remove: () => hidden.delete(listener) }
    }) as never)
    const scroll = ScrollView.prototype as unknown as { getInnerViewRef: () => object; measureInWindow: (done: (...at: number[]) => void) => void; scrollTo: (options: object) => void }
    scrollTo = jest.spyOn(scroll, 'scrollTo').mockImplementation(() => {})
    scrollTo.mockClear()
    jest.spyOn(scroll, 'getInnerViewRef').mockReturnValue({})
    jest.spyOn(scroll, 'measureInWindow').mockImplementation((done) => done(0, PAGE.y, 390, PAGE.height))
    jest.spyOn(Text.prototype as unknown as { measureLayout: (...args: unknown[]) => void }, 'measureLayout')
      .mockImplementation((_content, onSuccess) => (onSuccess as (...at: number[]) => void)(0, place.y, 390, place.height))
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: WINDOW, scale: 3, fontScale: 1 })
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false)
    keyboard({ up: false })
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  function keyboard({ focused = false, up }: { focused?: boolean; up: boolean }) {
    jest.spyOn(KeyboardController, 'isVisible').mockReturnValue(up)
    jest.spyOn(KeyboardController, 'state').mockReturnValue({ height: up ? KEYBOARD : 0 } as never)
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue((focused ? {} : null) as never)
  }
  const keyboardLeft = () => act(async () => {
    keyboard({ up: false })
    hidden.forEach((listener) => listener())
  })
  const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms) })
  const form = (notice: React.ReactNode) => <FormScrollView testID="form">{notice}</FormScrollView>
  /** The form without a message, scrolled to its top, and then with it. */
  const appear = async (notice = <FormNotice tone="destructive">{TEXT}</FormNotice>) => {
    const view = await render(form(null))
    await fireEvent(screen.getByTestId('form'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: PAGE.height } } })
    await view.rerender(form(notice))
    return view
  }

  it('scrolls until the message is in view', async () => {
    await appear()
    expect(scrollTo.mock.calls).toEqual([[{ y: 650 + 50 + MARGIN - PAGE.height, animated: true }]])
  })

  it('leaves the page alone when the message is in view already', async () => {
    place = { y: 300, height: 50 }
    await appear()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('jumps with reduced motion', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true)
    await appear()
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ animated: false }))
  })

  it('shows it above a keyboard that stays, once', async () => {
    place = { y: 400, height: 50 }
    keyboard({ focused: true, up: true })
    await appear()
    // The tab bar under the page is covered too: the keyboard takes 250pt of the page.
    expect(scrollTo.mock.calls).toEqual([[{ y: 400 + 50 + MARGIN - (PAGE.height - 250), animated: true }]])
    await wait(1000)
    expect(scrollTo).toHaveBeenCalledTimes(1)
  })

  it('shows it again when the keyboard leaves after all, which moves the page', async () => {
    keyboard({ focused: true, up: true })
    await appear()
    await keyboardLeft()
    expect(scrollTo).toHaveBeenCalledTimes(2)
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 650 + 50 + MARGIN - PAGE.height, animated: true })
  })

  it('waits for a keyboard that is leaving, but not forever', async () => {
    keyboard({ up: true })
    const view = await appear()
    expect(scrollTo).not.toHaveBeenCalled()
    await keyboardLeft()
    expect(scrollTo).toHaveBeenCalledTimes(1)

    keyboard({ up: true })
    await view.rerender(form(<FormNotice tone="destructive">Another one</FormNotice>))
    expect(scrollTo).toHaveBeenCalledTimes(1)
    await wait(1000)
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('scrolls nothing for a message that is gone by then', async () => {
    keyboard({ up: true })
    const view = await appear()
    await view.rerender(form(null))
    await keyboardLeft()
    await wait(1000)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each([
    ['that refuses nothing', <FormNotice key="a">Saved</FormNotice>],
    ['about a part that did not load', <FormNotice inPlace key="b" tone="destructive">{TEXT}</FormNotice>],
  ])('stays put for a message %s', async (_, notice) => {
    await appear(notice)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
