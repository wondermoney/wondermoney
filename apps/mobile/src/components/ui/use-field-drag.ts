import { useEffect, useState } from 'react'
import { AccessibilityInfo, Platform, type LayoutChangeEvent } from 'react-native'

/** Whether a finger explores the screen instead of pressing what is under it (TalkBack). */
function useTouchExploration(enabled: boolean): boolean {
  const [exploring, setExploring] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let current = true
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', (on) => { current = false; setExploring(on) })
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => { if (current) setExploring(on) })
    return () => { current = false; subscription.remove() }
  }, [enabled])
  return exploring
}

/**
 * Lets a drag that starts on a one-line text field scroll the form on Android.
 *
 * React Native's text field keeps a drag while its text can scroll, and
 * Android says that of any text on one line that is right-aligned or centred.
 * So the field is `fitted`: as wide as its text, and left-aligned. Where that
 * is not enough, whatever holds the field takes the touches until it has focus
 * (`pointerEvents` of a view around it): a text wider than the `room` there
 * is, and a `masked` one, whose dots are not as wide as its text.
 *
 * A field in a box keeps the box's width, so it can't tell its text's
 * (`BoxedInput`). There a text that has moved in its field is the sign that it
 * is wider: Android moves it to its end when it is set or typed.
 *
 * None of this applies with TalkBack: exploring by touch finds a field only by
 * the field's own touches, and a narrow one is easily missed. There a drag with
 * two fingers has to start beside the field.
 */
export function useFieldDrag({ enabled = true, focused, masked = false }: { enabled?: boolean; focused: boolean; masked?: boolean }) {
  const android = Platform.OS === 'android' && enabled
  const exploring = useTouchExploration(android)
  const [room, setRoom] = useState(0)
  const [taken, setTaken] = useState(0)
  const [moved, setMoved] = useState(false)
  const full = room > 0 && taken >= room - 1
  return {
    /** Render the field in a view of its own, with `pointerEvents` and `collapsable={false}`. */
    android,
    fitted: android && !exploring && !masked,
    pointerEvents: !exploring && !focused && (full || masked || moved) ? 'none' as const : 'box-none' as const,
    onRoomLayout: (event: LayoutChangeEvent) => { if (android) setRoom(event.nativeEvent.layout.width) },
    onTextMove: (event: { nativeEvent: { contentOffset: { x: number } } }) => setMoved(event.nativeEvent.contentOffset.x > 0),
    onTakenLayout: (event: LayoutChangeEvent) => { if (android) setTaken(event.nativeEvent.layout.width) },
  }
}
