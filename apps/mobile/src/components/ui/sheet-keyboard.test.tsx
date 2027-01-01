import { useLayoutEffect } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { DeviceEventEmitter, Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, type KeyboardEvent } from 'react-native'
import { KeyboardEvents, useFocusedInputHandler, useKeyboardContext, type KeyboardEventData } from 'react-native-keyboard-controller'
import { useAnimatedStyle } from 'react-native-reanimated'

import { OptionSheet, Sheet } from './sheet'

// Reanimated's jest mock makes a new shared value on every render; the sheet keeps its own across renders.
jest.mock('react-native-reanimated', () => {
  const reanimated = jest.requireActual('react-native-reanimated/mock')
  const { useRef } = jest.requireActual('react')
  return {
    ...reanimated,
    useAnimatedStyle: jest.fn(reanimated.useAnimatedStyle),
    useSharedValue: (init: unknown) => useRef({ value: init }).current,
  }
})

const mockWindow = { width: 1032, height: 1376, scale: 2, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}))

function setWindow(width: number, height: number) {
  mockWindow.width = width
  mockWindow.height = height
}

/** A keyboard frame as iOS reports it: `height` points tall, docked on the bottom edge unless `top` says otherwise. */
function keyboardEvent(height: number, top = mockWindow.height - height): KeyboardEvent {
  return {
    duration: 0,
    easing: 'keyboard',
    startCoordinates: { screenX: 0, screenY: mockWindow.height, width: mockWindow.width, height: 0 },
    endCoordinates: { screenX: 0, screenY: top, width: mockWindow.width, height },
  }
}

type KeyboardEventName = 'keyboardWillShow' | 'keyboardDidShow' | 'keyboardWillChangeFrame' | 'keyboardWillHide'

/** Sends iOS's keyboard notifications in order, and lets the sheet read the frame a tick later. */
async function keyboard(...events: [KeyboardEventName, KeyboardEvent][]) {
  await act(async () => {
    for (const [name, event] of events) DeviceEventEmitter.emit(name, event)
    jest.runOnlyPendingTimers()
  })
}

const showKeyboard = (height: number) =>
  keyboard(['keyboardWillChangeFrame', keyboardEvent(height)], ['keyboardWillShow', keyboardEvent(height)])

// The 403pt software keyboard of an iPad 13" in portrait, and the 68.5pt frame iPadOS reports for
// a hardware keyboard's shortcut bar; both measured on the simulator.
const IPAD_KEYBOARD = 403
const SHORTCUT_BAR = 68.5

let focused: { measureLayout: jest.Mock; __nativeTag?: number } | null = null

/** The sheet's scroll view, and the view around it, which the panel lays out. */
function scrollerOf(panel: string) {
  const views = screen.getByTestId(panel).children.filter((child) => typeof child !== 'string')
  for (const area of views) {
    const scroller = area.children.find((child) => typeof child !== 'string' && child.props.keyboardShouldPersistTaps)
    if (scroller && typeof scroller !== 'string') return { area, scroller }
  }
  throw new Error('The sheet has no scroll view')
}

const overflowOf = (view: { props: Record<string, unknown> }) => (StyleSheet.flatten(view.props.style as never) as { overflow?: string }).overflow

/** Where a sheet's panel rests: the scrim's padding is how far it sits above the window's bottom edge. */
function liftOf(dismissLabel: string): number {
  const scrim = screen.getByLabelText(dismissLabel).parent
  return (StyleSheet.flatten(scrim?.props.style).paddingBottom as number | undefined) ?? 0
}

describe('a bottom sheet and the keyboard', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    focused = null
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => focused as never)
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false)
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    setWindow(1032, 1376)
  })

  const renderSheet = () =>
    render(
      <Sheet onClose={() => {}} testID="panel" title="Filters" visible>
        <TextInput accessibilityLabel="Merchant" />
      </Sheet>,
    )

  it('rests on the bottom edge with no keyboard', async () => {
    await renderSheet()
    expect(liftOf('Filters')).toBe(0)
  })

  it('puts nothing between the scrim and the panel, so the panel ends on the scrim’s bottom edge', async () => {
    // The panel's maxHeight is a percentage. Inside a wrapper sized to its content it was a share of
    // that content, and the rest of the wrapper showed under the panel as a ~120pt gap on an iPad.
    await renderSheet()
    expect(screen.getByTestId('panel').parent).toBe(screen.getByLabelText('Filters').parent)
  })

  it.each([
    ['a hardware keyboard’s shortcut bar', SHORTCUT_BAR],
    ['a software keyboard', IPAD_KEYBOARD],
  ])('stays on the bottom edge when iPadOS reports %s with nothing focused', async (_, height) => {
    await renderSheet()
    await showKeyboard(height)
    await keyboard(['keyboardDidShow', keyboardEvent(height)])
    expect(liftOf('Filters')).toBe(0)
  })

  it('rises onto the software keyboard while a field in it has focus, and comes back down when it hides', async () => {
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await showKeyboard(IPAD_KEYBOARD)
    expect(liftOf('Filters')).toBe(IPAD_KEYBOARD)

    await keyboard(['keyboardWillChangeFrame', keyboardEvent(IPAD_KEYBOARD, mockWindow.height)], ['keyboardWillHide', keyboardEvent(IPAD_KEYBOARD, mockWindow.height)])
    expect(liftOf('Filters')).toBe(0)
  })

  it('rises when the field’s focus reaches it only after the keyboard has shown', async () => {
    await renderSheet()
    await showKeyboard(IPAD_KEYBOARD)
    expect(liftOf('Filters')).toBe(0)
    focused = { measureLayout: jest.fn() }
    await keyboard(['keyboardDidShow', keyboardEvent(IPAD_KEYBOARD)])
    expect(liftOf('Filters')).toBe(IPAD_KEYBOARD)
  })

  it('rises onto an iPhone keyboard in landscape as far as the keyboard covers the window', async () => {
    setWindow(874, 402)
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await showKeyboard(209)
    expect(liftOf('Filters')).toBe(209)
  })

  it('comes back down when a hardware keyboard connects while a field has focus', async () => {
    // What the simulator sends: the shortcut bar's frame, then "will hide" for the software keyboard.
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await showKeyboard(IPAD_KEYBOARD)
    await keyboard(['keyboardWillChangeFrame', keyboardEvent(SHORTCUT_BAR)], ['keyboardWillHide', keyboardEvent(SHORTCUT_BAR)])
    expect(liftOf('Filters')).toBe(0)
  })

  describe('opened while a field has focus', () => {
    // iOS gives the focus back after a Modal to the field that had it when the Modal was presented. Whether it
    // does on a phone can't be seen here; these hold the order: the field natively blurred, then the Modal.
    const picker = (visible: boolean) => <OptionSheet dismissLabel="Close category" onClose={() => {}} onSelect={() => {}} options={[{ value: 'a', label: 'Groceries' }]} title="Category" visible={visible} />
    const shown = () => screen.queryByText('Groceries') !== null
    const hides = () => keyboard(['keyboardWillHide', keyboardEvent(IPAD_KEYBOARD, mockWindow.height)])
    const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms) })
    let dismiss: jest.SpyInstance

    beforeEach(() => {
      jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
      focused = { measureLayout: jest.fn() }
      dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => { focused = null })
    })

    it('shows once the keyboard starts to hide, on the bottom edge', async () => {
      const { rerender } = await render(picker(false))
      expect(dismiss).not.toHaveBeenCalled()

      await rerender(picker(true))
      expect(dismiss).toHaveBeenCalledTimes(1)
      expect(shown()).toBe(false)

      await hides()
      expect(shown()).toBe(true)
      expect(liftOf('Close category')).toBe(0)
    })

    it('waits too when it is visible from its first render', async () => {
      await render(picker(true))
      expect(shown()).toBe(false)
      await hides()
      expect(shown()).toBe(true)
    })

    it('shows after a short while when no keyboard hides, as with a hardware keyboard', async () => {
      await render(picker(true))
      await wait(1000)
      expect(shown()).toBe(true)
    })

    it('stays closed when it is closed before it could show, and waits again the next time', async () => {
      const { rerender } = await render(picker(true))
      await rerender(picker(false))
      await hides()
      await wait(1000)
      expect(shown()).toBe(false)

      focused = { measureLayout: jest.fn() }
      await rerender(picker(true))
      expect(shown()).toBe(false)
      await hides()
      expect(shown()).toBe(true)
    })

    it('leaves nothing waiting when it is unmounted before it could show', async () => {
      const before = DeviceEventEmitter.listenerCount('keyboardWillHide')
      const { unmount } = await render(picker(true))
      expect(DeviceEventEmitter.listenerCount('keyboardWillHide')).toBe(before + 1)
      await unmount()
      expect(DeviceEventEmitter.listenerCount('keyboardWillHide')).toBe(before)
    })

    it('keeps the focus of a field of its own, however often it renders', async () => {
      const { rerender } = await render(picker(true))
      await hides()
      focused = { measureLayout: jest.fn() }
      await rerender(picker(true))
      expect(shown()).toBe(true)
      expect(dismiss).toHaveBeenCalledTimes(1)
    })
  })

  it('shows in the same render, and leaves the keyboard alone, with no field focused', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss')
    const mounted: string[] = []
    const Mark = ({ children, name }: { children?: React.ReactNode; name: string }) => {
      useLayoutEffect(() => { mounted.push(name) }, [name])
      return children ?? null
    }
    // In one commit a child is mounted before its parent; a sheet shown later would come second.
    await render(
      <Mark name="screen">
        <Sheet onClose={() => {}} title="Filters" visible><Mark name="sheet" /></Sheet>
      </Mark>,
    )
    expect(mounted).toEqual(['sheet', 'screen'])
    expect(dismiss).not.toHaveBeenCalled()
  })

  it('stays on the bottom edge when it opens over a keyboard that is up with nothing focused', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true)
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(keyboardEvent(IPAD_KEYBOARD).endCoordinates)
    await renderSheet()
    expect(liftOf('Filters')).toBe(0)
  })

  it('stays on the bottom edge under a floating keyboard', async () => {
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await showKeyboard(280)
    await keyboard(['keyboardWillChangeFrame', keyboardEvent(280, 500)])
    expect(liftOf('Filters')).toBe(0)
  })

  it('keeps an option sheet on the bottom edge under a shortcut bar while no text field has focus', async () => {
    await render(<OptionSheet dismissLabel="Close sort" onClose={() => {}} onSelect={() => {}} options={[{ value: 'a', label: 'A' }]} title="Sort" visible />)
    await showKeyboard(SHORTCUT_BAR)
    expect(liftOf('Close sort')).toBe(0)
  })

  it.each([
    ['a sheet', <Sheet closeLabel="Close" footer={<Text>Save</Text>} key="sheet" onClose={() => {}} testID="panel" title="Filters" visible><Text>Body</Text></Sheet>],
    ['an option sheet', <OptionSheet key="options" onClose={() => {}} onSelect={() => {}} options={[{ value: 'one', label: 'One' }]} testID="panel" title="Filters" visible />],
  ])('clips the scroll view of %s in a view of its own, and leaves the panel its shadow', async (_, element) => {
    // While the keyboard leaves, the scroll view can be at its full height with the panel still growing.
    // Only the two clipping properties show here; the animation is native.
    await render(element)
    const { area, scroller } = scrollerOf('panel')
    expect(overflowOf(area)).toBe('hidden')
    expect(area.children).toEqual([scroller])
    // iOS draws no shadow for a view that clips.
    expect(StyleSheet.flatten(screen.getByTestId('panel').props.style)).toMatchObject({ shadowOpacity: 0.18 })
    expect(overflowOf(screen.getByTestId('panel'))).toBeUndefined()
  })

  it('scrolls the focused field back into view when the keyboard shortens the panel', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (options: { y: number }) => void }, 'scrollTo')
    jest.spyOn(ScrollView.prototype as unknown as { getInnerViewRef: () => object }, 'getInnerViewRef').mockReturnValue({})
    // A field 40pt tall, 600pt down the sheet's content.
    const field = { top: 600, height: 40 }
    await render(
      <Sheet onClose={() => {}} testID="panel" title="Filters" visible>
        <Text>Body</Text>
      </Sheet>,
    )
    focused = { measureLayout: jest.fn((_relativeTo, onSuccess: (x: number, y: number, w: number, h: number) => void) => onSuccess(0, field.top, 760, field.height)) }
    const { scroller } = scrollerOf('panel')
    const layout = (height: number) => fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 760, height } } })

    await layout(900)
    expect(scrollTo).not.toHaveBeenCalled()

    await layout(450)
    const { y } = scrollTo.mock.calls[0]?.[0] as { y: number }
    expect(y).toBeLessThanOrEqual(field.top)
    expect(y + 450).toBeGreaterThanOrEqual(field.top + field.height)
  })

  describe('a message typed in it', () => {
    /** A field of the sheet, with the React tag that the cursor's events name it by. */
    const fieldAt = (tag: number, place: { top: number; height: number }) => ({
      __nativeTag: tag,
      measureLayout: jest.fn((_relativeTo, onSuccess: (x: number, y: number, w: number, h: number) => void) => onSuccess(0, place.top, 300, place.height)),
    })

    /** A message 100pt down the content of a sheet that shows 200pt of it, and where the sheet scrolled to. */
    const typeMessage = async () => {
      const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (options: { y: number }) => void }, 'scrollTo').mockImplementation(() => {})
      scrollTo.mockClear()
      jest.spyOn(ScrollView.prototype as unknown as { getInnerViewRef: () => object }, 'getInnerViewRef').mockReturnValue({})
      const field = { top: 100, height: 80 }
      await render(<Sheet onClose={() => {}} testID="panel" title="Feedback" visible><Text>Body</Text></Sheet>)
      focused = fieldAt(1, field)
      const { scroller } = scrollerOf('panel')
      const grow = async (height: number) => {
        field.height = height
        await fireEvent(scroller, 'contentSizeChange', 300, field.top + height + 12)
      }
      const cursorAt = (line: number, target = 1) => act(async () => {
        const handler = jest.mocked(useFocusedInputHandler).mock.lastCall?.[0]
        const point = (y: number) => ({ x: 0, y, position: line })
        handler?.onSelectionChange?.({ target, selection: { start: point(line * 24 + 4), end: point(line * 24 + 28) } } as never)
        jest.runOnlyPendingTimers()
      })
      await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 200 } } })
      await grow(80)
      await cursorAt(0)
      const offset = () => (scrollTo.mock.lastCall?.[0] as { y: number } | undefined)?.y
      const scrolled = (y: number) => fireEvent(scroller, 'scroll', { nativeEvent: { contentOffset: { x: 0, y } } })
      return { cursorAt, grow, offset, scrolled, scrollTo }
    }

    it('keeps the line being typed in view as the field grows', async () => {
      const { cursorAt, grow, offset, scrolled } = await typeMessage()
      expect(offset()).toBeUndefined()
      for (let line = 1; line < 10; line += 1) {
        // iOS reports the cursor first, and the field grows after it.
        await cursorAt(line)
        await grow(Math.max(80, (line + 1) * 24 + 8))
        if (offset() !== undefined) await scrolled(offset()!)
      }
      // The tenth line ends 344pt down, and the content 360pt.
      expect(offset()! + 200).toBeGreaterThanOrEqual(344)
      expect(offset()! + 200).toBeLessThanOrEqual(360)

      // Back on the first line, which was out of view by then.
      await cursorAt(0)
      expect(offset()).toBeLessThanOrEqual(104)
    })

    it('stays still while the cursor is on the same line, and when something else in the sheet grows', async () => {
      const { cursorAt, grow, scrolled, scrollTo } = await typeMessage()
      await cursorAt(1)
      await scrolled(0)
      scrollTo.mockClear()
      await cursorAt(1)
      await grow(80)
      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('doesn’t go back to the field before when iOS reports the next one’s cursor first', async () => {
      const { cursorAt, grow, offset, scrolled, scrollTo } = await typeMessage()
      // A second field 600pt down, scrolled to and tapped: the first is out of view and still counts as focused.
      await grow(1000)
      await scrolled(500)
      scrollTo.mockClear()
      await cursorAt(5, 2)
      await cursorAt(6, 2)
      expect(scrollTo).not.toHaveBeenCalled()

      // Its position counts from the start: the first new line typed in it is followed at once.
      focused = fieldAt(2, { top: 600, height: 300 })
      await cursorAt(7, 2)
      expect(offset()! + 200).toBeGreaterThanOrEqual(600 + 7 * 24 + 28)
    })
  })

  describe('with large text', () => {
    afterEach(() => { mockWindow.fontScale = 1 })

    it.each([[1, false], [1.786, false], [2, true], [3.571, true]])('at %s scrolls its title and footer with the content: %s', async (fontScale, scrolls) => {
      mockWindow.fontScale = fontScale
      await render(
        <Sheet closeLabel="Close" footer={<Text>Send</Text>} onClose={() => {}} testID="panel" title="Feedback" visible>
          <TextInput accessibilityLabel="Message" />
        </Sheet>,
      )
      const { scroller } = scrollerOf('panel')
      expect(within(scroller).getByLabelText('Message')).toBeTruthy()
      for (const text of ['Feedback', 'Send']) {
        expect(screen.getByText(text)).toBeTruthy()
        expect(within(scroller).queryByText(text) !== null).toBe(scrolls)
      }
    })
  })
})

type AndroidKeyboardEventName = 'keyboardWillShow' | 'keyboardDidShow' | 'keyboardWillHide' | 'keyboardDidHide'

// The keyboard of a Pixel 8 with gesture navigation, 336dp: with the app edge-to-edge, keyboard-controller's
// height is the keyboard's whole inset from the bottom edge, navigation bar included.
const ANDROID_KEYBOARD = 336

describe('a bottom sheet and the keyboard on Android', () => {
  let listeners: Map<AndroidKeyboardEventName, Set<(event: KeyboardEventData) => void>>
  // keyboard-controller's animated keyboard height: 0 down to minus the keyboard's height.
  const keyboardHeight = (useKeyboardContext() as { reanimated: { height: { value: number } } }).reanimated.height
  // Reanimated's mock works out an animated style only when the component renders.
  let renderAgain: () => Promise<void>

  /** An event as keyboard-controller sends it. */
  const androidEvent = (height: number): KeyboardEventData => ({
    height,
    duration: 285,
    timestamp: 0,
    target: focused ? 1 : -1,
    type: 'default',
    appearance: 'light',
  })

  /**
   * Sends keyboard-controller's events in order, with its animated height where each one leaves it
   * (a "will" event's height is where the keyboard is going), lets the sheet read them a tick later,
   * and renders the sheet again so the mock works out its animated style.
   */
  async function androidKeyboard(...events: [AndroidKeyboardEventName, number][]) {
    await act(async () => {
      for (const [name, height] of events) {
        keyboardHeight.value = -height
        listeners.get(name)?.forEach((listener) => listener(androidEvent(height)))
      }
      jest.runOnlyPendingTimers()
    })
    await renderAgain()
  }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.replaceProperty(Platform, 'OS', 'android')
    focused = null
    keyboardHeight.value = 0
    listeners = new Map()
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => focused as never)
    // The library's mock is already a jest.fn, which spyOn reuses: clear its calls from earlier tests.
    jest.mocked(KeyboardEvents.addListener).mockClear()
    jest.mocked(useAnimatedStyle).mockClear()
    jest.spyOn(KeyboardEvents, 'addListener').mockImplementation((name, listener) => {
      const set = listeners.get(name as AndroidKeyboardEventName) ?? new Set()
      set.add(listener)
      listeners.set(name as AndroidKeyboardEventName, set)
      return { remove: () => set.delete(listener) } as never
    })
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
    keyboardHeight.value = 0
  })

  const sheet = (visible = true) => (
    <Sheet onClose={() => {}} testID="panel" title="Filters" visible={visible}>
      <TextInput accessibilityLabel="Merchant" />
    </Sheet>
  )

  /** `make` builds a new element each time, so rendering again isn't skipped as unchanged. */
  async function renderSheet(make = () => sheet()) {
    const { rerender } = await render(make())
    renderAgain = async () => {
      await rerender(make())
    }
    return rerender
  }

  it('doesn’t clip around the scroll view, as the panel has no layout animation', async () => {
    await renderSheet()
    expect(overflowOf(scrollerOf('panel').area)).toBeUndefined()
  })

  it('rises onto the keyboard while a field in it has focus, and comes back down when it hides', async () => {
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await androidKeyboard(['keyboardWillShow', ANDROID_KEYBOARD], ['keyboardDidShow', ANDROID_KEYBOARD])
    expect(liftOf('Filters')).toBe(ANDROID_KEYBOARD)

    // Done on the keyboard: the field loses its focus, then the keyboard hides.
    focused = null
    await androidKeyboard(['keyboardWillHide', 0], ['keyboardDidHide', 0])
    expect(liftOf('Filters')).toBe(0)
  })

  it('rides the keyboard from its first frame, when the field already has focus as it starts to show', async () => {
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await act(async () => {
      keyboardHeight.value = -24
      listeners.get('keyboardWillShow')?.forEach((listener) => listener(androidEvent(ANDROID_KEYBOARD)))
    })
    await renderAgain()
    expect(liftOf('Filters')).toBe(24)
  })

  it('stays on the bottom edge while the keyboard shows with nothing focused, and rises once a field has focus', async () => {
    await renderSheet()
    await androidKeyboard(['keyboardWillShow', ANDROID_KEYBOARD], ['keyboardDidShow', ANDROID_KEYBOARD])
    expect(liftOf('Filters')).toBe(0)

    focused = { measureLayout: jest.fn() }
    await androidKeyboard(['keyboardDidShow', ANDROID_KEYBOARD])
    expect(liftOf('Filters')).toBe(ANDROID_KEYBOARD)
  })

  it('comes back down when the keyboard hides while the field keeps its focus', async () => {
    // The back button closes the keyboard and leaves the field focused.
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await androidKeyboard(['keyboardWillShow', ANDROID_KEYBOARD], ['keyboardDidShow', ANDROID_KEYBOARD])
    expect(liftOf('Filters')).toBe(ANDROID_KEYBOARD)

    await androidKeyboard(['keyboardWillHide', 0], ['keyboardDidHide', 0])
    expect(liftOf('Filters')).toBe(0)
  })

  it('stays on the bottom edge under a floating keyboard, which takes no height from the window', async () => {
    await renderSheet()
    focused = { measureLayout: jest.fn() }
    await androidKeyboard(['keyboardWillShow', 0], ['keyboardDidShow', 0])
    expect(liftOf('Filters')).toBe(0)
  })

  it('keeps an option sheet on the bottom edge while no text field has focus', async () => {
    await renderSheet(() => <OptionSheet dismissLabel="Close sort" onClose={() => {}} onSelect={() => {}} options={[{ value: 'a', label: 'A' }]} title="Sort" visible />)
    await androidKeyboard(['keyboardWillShow', ANDROID_KEYBOARD], ['keyboardDidShow', ANDROID_KEYBOARD])
    expect(liftOf('Close sort')).toBe(0)
  })

  it('leaves the keyboard alone while the sheet is hidden, and stops listening once it closes', async () => {
    // Forms keep several sheets mounted and hidden: none follows the keyboard, frame by frame or otherwise.
    const rerender = await renderSheet(() => sheet(false))
    expect(KeyboardEvents.addListener).not.toHaveBeenCalled()
    expect(useAnimatedStyle).not.toHaveBeenCalled()

    await rerender(sheet(true))
    expect(KeyboardEvents.addListener).toHaveBeenCalled()
    await rerender(sheet(false))
    expect([...listeners.values()].every((set) => set.size === 0)).toBe(true)
  })
})
