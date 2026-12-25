import { useWindowDimensions } from 'react-native'

/**
 * Whether the system font size is past 1.3, where two figures side by side stop fitting a phone.
 * A pair laid out in fixed halves stacks then, so each amount keeps the size the person asked for.
 */
export function useLargeText(): boolean {
  return useWindowDimensions().fontScale > 1.3
}
