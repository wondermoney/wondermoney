import { useImperativeHandle, useRef, type ComponentProps } from 'react'
import { Platform, type ScrollViewProps } from 'react-native'
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller'

import { ScrollIntoViewContext, useScrollIntoView } from '@/components/ui/scroll-into-view'
import { themeTokens } from '@/theme/tokens'

export type FormScrollViewRef = KeyboardAwareScrollViewRef

/**
 * The scroll view for a screen people type into: when a field takes focus it
 * scrolls that field above the keyboard, leaving `bottomOffset` (24pt) clear.
 * React Native's `KeyboardAvoidingView` can't do this on Android: Expo apps
 * draw edge-to-edge, so the window no longer resizes for the keyboard.
 * Taps on another field or a button go through while the keyboard is open.
 * Needs the `KeyboardProvider` mounted in the root layout. Anything else in it that opens, such as a
 * date row's calendar, scrolls into view through `ScrollIntoViewContext`.
 *
 * With pull-to-refresh on iOS the room for the keyboard is a spacer (`layout`), not a content
 * inset: iOS adds the spinner's height to the top inset and takes it off again when the refresh
 * ends. An inset set in between, as when a save closes the keyboard and refetches, ends up
 * negative, and the top of the page stays out of reach (#2522).
 */
export function FormScrollView(props: ComponentProps<typeof KeyboardAwareScrollView>) {
  const mode = Platform.OS === 'ios' && props.refreshControl ? 'layout' : 'insets'
  // The two modes render different scroll views, and the library only follows the first one.
  return <Scroller key={mode} {...props} mode={props.mode ?? mode} />
}

function Scroller({
  bottomOffset = themeTokens.spacing[6],
  keyboardShouldPersistTaps = 'handled',
  onLayout,
  onScroll,
  ref,
  ...props
}: ComponentProps<typeof KeyboardAwareScrollView>) {
  const scroller = useRef<FormScrollViewRef>(null)
  useImperativeHandle(ref, () => scroller.current as FormScrollViewRef, [])
  const area = useScrollIntoView(scroller)
  return (
    // Around the scroll view, not in it: a list finds its sticky headers among the scroll view's own children.
    <ScrollIntoViewContext value={area.scrollIntoView}>
      <KeyboardAwareScrollView
        bottomOffset={bottomOffset}
        keyboardShouldPersistTaps={keyboardShouldPersistTaps}
        {...props}
        onLayout={(event) => { area.onLayout(event); onLayout?.(event) }}
        onScroll={(event) => { area.onScroll(event); onScroll?.(event) }}
        ref={scroller}
      />
    </ScrollIntoViewContext>
  )
}

/**
 * `renderScrollComponent` for a `FlatList` whose rows or header hold text fields: the list
 * then scrolls as a `FormScrollView`. The list's ref and scroll props pass through.
 */
export const renderFormScrollView = (props: ScrollViewProps) => <FormScrollView {...props} />
