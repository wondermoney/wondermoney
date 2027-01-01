import { useState } from 'react'
import { useWindowDimensions, type LayoutChangeEvent, type TextStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { linesIn, scaleThatFits, type TextRole } from './text-width'

const LINES = 3

/**
 * Keeps the words of a header title whole with larger text. The title takes the largest size, up to
 * the one the person chose, in which each word fits its line and the title takes three lines at most.
 * It never gets smaller than at the normal size; a word too long even for that ends with "…".
 *
 * Put `onLayout` on a view whose width doesn't depend on the title. At the normal size nothing changes.
 *
 * @param estimate The title's room until that view is laid out.
 */
export function useTitleFit(title: string, estimate: number, variant: TextRole = 'title'): {
  onLayout: (event: LayoutChangeEvent) => void
  larger: boolean
  text: { style?: TextStyle; numberOfLines?: number }
} {
  const { fontScale } = useWindowDimensions()
  const [measured, setMeasured] = useState<number | null>(null)
  const room = measured ?? estimate
  const larger = fontScale > 1
  const scale = scaleThatFits(title, variant, room, fontScale, LINES)
  const { fontSize, lineHeight } = themeTokens.typography.scale[variant]
  const share = scale / fontScale
  return {
    onLayout: ({ nativeEvent }) => setMeasured(nativeEvent.layout.width),
    larger,
    text: !larger ? {} : {
      ...(share < 1 ? { style: { fontSize: fontSize * share, lineHeight: lineHeight * share } } : null),
      ...(linesIn(title, variant, room, scale) === Infinity ? { numberOfLines: 1 } : null),
    },
  }
}
