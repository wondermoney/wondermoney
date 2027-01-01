import { useEffect, useState } from 'react'
import { Keyboard, Platform, TextInput } from 'react-native'

/** The rule on both platforms: the keyboard counts only while a text field, anywhere in the app, has focus. */
export const hasFocusedField = () => TextInput.State.currentlyFocusedInput() != null

/** How long a Modal waits for a keyboard to hide that may not be there: a hardware keyboard has none. */
const BLUR_LIMIT_MS = 250

/**
 * Whether a Modal asked for with `visible` may show. On iOS it waits for a focused field to be blurred.
 * Every Modal that can open while a text field has focus passes its `visible` through this.
 *
 * UIKit remembers the focused field when a Modal is presented and gives it back the focus, and the
 * keyboard, when the Modal goes. Neither React Native nor react-native-screens has a say in that, so
 * the field has to be blurred natively before the Modal is presented. Blurring it and showing the Modal
 * one render later is too soon: a mount step always takes the newest tree, so the Modal can be presented
 * by a step queued before the blur. `keyboardWillHide` can only come after the blur. With no field
 * focused the Modal shows in the same render.
 */
export function useFieldBlurred(visible: boolean): boolean {
  const [state, setState] = useState({ visible: false, waiting: false })
  // Decided while rendering, so a Modal that need not wait is not drawn a render late.
  if (visible !== state.visible) setState({ visible, waiting: visible && Platform.OS === 'ios' && hasFocusedField() })
  const { waiting } = state

  useEffect(() => {
    if (!waiting) return
    const show = () => setState((current) => ({ ...current, waiting: false }))
    const subscription = Keyboard.addListener('keyboardWillHide', show)
    const limit = setTimeout(show, BLUR_LIMIT_MS)
    Keyboard.dismiss()
    return () => {
      subscription.remove()
      clearTimeout(limit)
    }
  }, [waiting])

  return visible && !waiting
}
