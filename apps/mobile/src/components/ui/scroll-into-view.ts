import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react'
import { AccessibilityInfo, Dimensions, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, type ViewInstance } from 'react-native'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

import { hasFocusedField } from '@/components/ui/field-focus'
import { themeTokens } from '@/theme/tokens'

type ScrollOptions = Readonly<{
  /** What the keyboard covers doesn't count as in view. */
  aboveKeyboard?: boolean
  animated?: boolean
  /** For something taller than the view itself: show its top rather than its end. */
  keepTop?: boolean
}>

/** Scrolls until `view` is in view with some room to spare. When it already is, nothing moves. */
type ScrollIntoView = (view: Pick<ViewInstance, 'measureLayout'> | null | undefined, options?: ScrollOptions) => void

/** The nearest `FormScrollView` or `Sheet`, for a part of it that grows, such as a date row's calendar. */
export const ScrollIntoViewContext = createContext<ScrollIntoView | null>(null)

/**
 * Follows a scroll view (`onScroll`, `onLayout`) and scrolls something inside it into view. Given
 * `onContentSizeChange` as well, it never scrolls past the end: iOS would leave the content there.
 */
export function useScrollIntoView(ref: RefObject<ScrollViewInstance | null>) {
  const offset = useRef(0)
  const viewport = useRef(0)
  const contentHeight = useRef(Infinity)
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
  }
  const onLayout = (event: LayoutChangeEvent) => {
    viewport.current = event.nativeEvent.layout.height
  }
  const onContentSizeChange = (_width: number, height: number) => {
    contentHeight.current = height
  }
  const scrollIntoView = useCallback<ScrollIntoView>((view, { aboveKeyboard = false, animated = true, keepTop = false } = {}) => {
    const scroller = ref.current
    const content = scroller?.getInnerViewRef()
    if (!view || !content) return
    // Fails, and nothing scrolls, when the view isn't in this scroll view.
    const scroll = (covered: number) => view.measureLayout(content, (_x, y, _width, height) => {
      const margin = themeTokens.spacing[4]
      const top = Math.max(0, y - margin)
      const end = Math.min(y + height + margin, contentHeight.current) - (viewport.current - covered)
      if (end > offset.current) ref.current?.scrollTo({ y: keepTop ? Math.min(end, top) : end, animated })
      else if (top < offset.current) ref.current?.scrollTo({ y: top, animated })
    }, () => {})
    if (!aboveKeyboard || !KeyboardController.isVisible()) { scroll(0); return }
    const keyboardTop = Dimensions.get('window').height - KeyboardController.state().height
    scroller?.measureInWindow((_x, y, _width, height) => scroll(Math.max(0, y + height - keyboardTop)))
  }, [ref])
  return { onContentSizeChange, onScroll, onLayout, scrollIntoView, viewport }
}

/** The longest anything waits for a keyboard to have left. */
const KEYBOARD_LEAVES_MS = 1000

/**
 * Calls `done` once the keyboard that is up has left, or with `false` when it hasn't after a second.
 *
 * `FormScrollView` moves the page back to where it was before the keyboard came, for as long as the keyboard
 * moves, so what scrolls sooner is undone. This waits for keyboard-controller's `keyboardDidHide`, not React
 * Native's. That one is iOS's and comes about 0.2s sooner: the library times its own end by the keyboard's
 * spring, and then sets the page once more.
 */
export function onKeyboardLeft(done: (left: boolean) => void): () => void {
  const stop = () => {
    subscription.remove()
    clearTimeout(limit)
  }
  const subscription = KeyboardEvents.addListener('keyboardDidHide', () => { stop(); done(true) })
  const limit = setTimeout(() => { stop(); done(false) }, KEYBOARD_LEAVES_MS)
  return stop
}

/**
 * Scrolls a message into view when it appears or changes, such as the one after a refused save. With the
 * keyboard up it shows at once above it, and again should the keyboard leave, as it does when the save
 * disables its fields. Returns the ref for the message. Null for none to show. A new `turn` (`useRefusal`)
 * shows the same message again.
 */
export function useMessageInView<T extends Pick<ViewInstance, 'measureLayout'>>(message: string | null, turn = 0): RefObject<T | null> {
  const scrollIntoView = useContext(ScrollIntoViewContext)
  const view = useRef<T>(null)
  useEffect(() => {
    if (!scrollIntoView || message === null) return
    let gone = false
    const show = () => {
      const scroll = (reduceMotion: boolean) => {
        if (!gone) scrollIntoView(view.current, { aboveKeyboard: true, animated: !reduceMotion })
      }
      AccessibilityInfo.isReduceMotionEnabled().then(scroll, () => scroll(false))
    }
    const keyboardUp = KeyboardController.isVisible()
    // With no field focused the keyboard is leaving already.
    const now = !keyboardUp || hasFocusedField()
    if (now) show()
    const stop = keyboardUp ? onKeyboardLeft((left) => { if (left || !now) show() }) : undefined
    return () => {
      gone = true
      stop?.()
    }
  }, [message, scrollIntoView, turn])
  return view
}

/**
 * Why the last save was refused, or null, with its setter and a `turn` that changes whenever it is set. As the
 * `key` of the message, the turn brings the same refusal into view again when it comes twice in a row.
 */
export function useRefusal<T>() {
  const [{ reason, turn }, setRefusal] = useState<{ reason: T | null; turn: number }>({ reason: null, turn: 0 })
  const setReason = useCallback((next: T | null) => setRefusal((last) => ({ reason: next, turn: last.turn + 1 })), [])
  return [reason, setReason, turn] as const
}
