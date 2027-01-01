import { useState } from 'react'
import { useWindowDimensions, type LayoutChangeEvent, type TextLayoutEvent, type TextStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { linesIn, scaleThatFits } from './text-width'
import { useUnbroken } from './use-whole-words'

const LINES = 3

/**
 * Keeps the words of a header title whole with larger text. The title takes the largest size, up to
 * the one the person chose, in which each word fits its line and the title takes three lines at most.
 * It never gets smaller than at the normal size.
 *
 * Put `onLayout` on a view whose width doesn't depend on the title. At the normal size nothing changes.
 *
 * @param estimate The title's room until that view is laid out.
 * @param longWordLines The lines a title may take when one of its words is too long even at the normal
 *   size. On one line it ends with "…"; on more the word breaks, so a name somebody typed can be read.
 */
export function useTitleFit(title: string, estimate: number, longWordLines = 1): {
  onLayout: (event: LayoutChangeEvent) => void
  larger: boolean
  text: { style?: TextStyle; numberOfLines?: number; onTextLayout?: (event: TextLayoutEvent) => void }
} {
  const { fontScale, width } = useWindowDimensions()
  const [measured, setMeasured] = useState<number | null>(null)
  const room = measured ?? estimate
  const larger = fontScale > 1
  // By the screen's width, not the room: a broken word and the measured room are reported together.
  const { scale, onTextLayout } = useUnbroken(title, 'title', scaleThatFits(title, 'title', room, fontScale, LINES), `${fontScale}|${width}`)
  const { fontSize, lineHeight } = themeTokens.typography.scale.title
  const share = scale / fontScale
  return {
    onLayout: ({ nativeEvent }) => setMeasured(nativeEvent.layout.width),
    larger,
    text: !larger ? {} : {
      onTextLayout,
      ...(share < 1 ? { style: { fontSize: fontSize * share, lineHeight: lineHeight * share } } : null),
      ...(linesIn(title, 'title', room, scale) === Infinity ? { numberOfLines: longWordLines } : null),
    },
  }
}
