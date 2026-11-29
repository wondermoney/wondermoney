import type { ComponentProps } from 'react'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'

import { themeTokens } from '@/theme/tokens'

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
