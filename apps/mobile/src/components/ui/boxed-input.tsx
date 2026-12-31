import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native'

import { useFieldDrag } from './use-field-drag'

/** How far a finger may move in a tap, a little more than Android's own 8 dp. */
const TAP_SLOP = 12

/**
 * The text input of a field in a box (`TextField`, `AuthTextInput`, `SettingsInput`).
 *
 * It is a plain `TextInput`, but on Android a drag that starts on it scrolls
 * the form also when its text is wider than the box (`useFieldDrag`). A tap
 * then sets the focus from here, with the caret where it last was. The view
 * is no control of its own, so TalkBack finds the field and nothing else.
 */
export function BoxedInput({ ref, ...props }: TextInputProps & { ref?: Ref<TextInputInstance> }) {
  const input = useRef<TextInputInstance>(null)
  useImperativeHandle(ref, () => input.current as TextInputInstance)
  const [focused, setFocused] = useState(false)
  const start = useRef({ pageX: 0, pageY: 0 })
  const drag = useFieldDrag({ enabled: !props.multiline, focused })
  // A text wider than the box ends in dots: iOS would drop the words that do not fit.
  if (!drag.android) return <TextInput ref={input} lineBreakModeIOS={props.multiline ? undefined : 'tail'} {...props} />
  const held = drag.pointerEvents === 'none'
  return (
    <View
      // Kept as a native view: dropped and added again as the field gets focus, it would take the focus away.
      collapsable={false}
      onResponderGrant={({ nativeEvent }) => { start.current = nativeEvent }}
      onResponderRelease={({ nativeEvent }) => {
        // A form that fits on the screen takes no drag: one that ends here is still not a tap.
        const moved = Math.hypot(nativeEvent.pageX - start.current.pageX, nativeEvent.pageY - start.current.pageY)
        if (moved < TAP_SLOP) input.current?.focus()
      }}
      onStartShouldSetResponder={() => held && props.editable !== false}
      pointerEvents={held ? 'box-only' : 'box-none'}
      testID={props.testID ? `${props.testID}-box` : undefined}
    >
      <TextInput
        ref={input}
        {...props}
        onBlur={(event) => { setFocused(false); props.onBlur?.(event) }}
        onFocus={(event) => { setFocused(true); props.onFocus?.(event) }}
        onScroll={(event) => { drag.onTextMove(event); props.onScroll?.(event) }}
      />
    </View>
  )
}
