import type { ViewStyle } from 'react-native'

import { themeTokens, type Palette } from '@/theme/tokens'

/** A second pixel of focus ink sits outside the field so its text and siblings stay put. */
export function fieldFrame(palette: Palette, focused: boolean, invalid: boolean): ViewStyle {
  const color = invalid ? palette.destructiveText : focused ? palette.ring : palette.input
  return {
    borderColor: color,
    borderWidth: 1,
    outlineColor: color,
    outlineWidth: focused ? 1 : 0,
  }
}

/** A grouped row has no individual border. Inset its focus outline to fit the clipped group. */
export function rowFocus(palette: Palette, invalid = false): ViewStyle {
  return {
    outlineColor: invalid ? palette.destructiveText : palette.ring,
    outlineWidth: 2,
    outlineOffset: -2,
    borderRadius: themeTokens.radius.xl,
  }
}
