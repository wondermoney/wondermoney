import type { ComponentProps } from 'react'
import type { ScrollViewProps } from 'react-native'
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller'

import { themeTokens } from '@/theme/tokens'

export type FormScrollViewRef = KeyboardAwareScrollViewRef

/**
 * The scroll view for a screen people type into: when a field takes focus it
 * scrolls that field above the keyboard, leaving `bottomOffset` (24pt) clear.
 * React Native's `KeyboardAvoidingView` can't do this on Android: Expo apps
 * draw edge-to-edge, so the window no longer resizes for the keyboard.
 * Taps on another field or a button go through while the keyboard is open.
 * Needs the `KeyboardProvider` mounted in the root layout.
 */
export function FormScrollView({
  bottomOffset = themeTokens.spacing[6],
  keyboardShouldPersistTaps = 'handled',
  ...props
}: ComponentProps<typeof KeyboardAwareScrollView>) {
  return <KeyboardAwareScrollView bottomOffset={bottomOffset} keyboardShouldPersistTaps={keyboardShouldPersistTaps} {...props} />
}

/**
 * `renderScrollComponent` for a `FlatList` whose rows or header hold text fields: the list
 * then scrolls as a `FormScrollView`. The list's ref and scroll props pass through.
 */
export const renderFormScrollView = (props: ScrollViewProps) => <FormScrollView {...props} />
