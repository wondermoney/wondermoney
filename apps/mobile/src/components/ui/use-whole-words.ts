import { useState } from 'react'
import { useWindowDimensions, type TextLayoutEvent, type TextStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { scaleThatFits, STEP, type TextRole } from './text-width'

/**
 * Keeps the words of a short text whole with larger text: a word wider than its line makes the whole
 * text smaller, never smaller than at the normal size. At the normal size nothing changes.
 *
 * The room is a guess from the screen's width, so nothing is measured beforehand: `useUnbroken` corrects it.
 *
 * @param inset What is beside the text on an ordinary page: the page's own edges, an icon, padding.
 * @param crowded Something takes room beside the text for a while. Afterwards it gets its size back.
 */
export function useWholeWords(text: string, variant: TextRole, inset: number, crowded = false): { style?: TextStyle; onTextLayout?: (event: TextLayoutEvent) => void } {
  const { fontScale, width } = useWindowDimensions()
  const fitted = scaleThatFits(text, variant, width - inset, fontScale)
  const { scale, onTextLayout } = useUnbroken(text, variant, fitted, `${fontScale}|${width}|${crowded}`)
  if (fontScale <= 1) return {}

  const share = scale / fontScale
  const { fontSize, lineHeight } = themeTokens.typography.scale[variant]
  return {
    ...(share < 1 ? { style: { fontSize: fontSize * share, lineHeight: lineHeight * share } } : null),
    onTextLayout,
  }
}

/**
 * The text scale to draw a text at, starting from the one it should fit in. If a word breaks all the
 * same, the phone says so (`onTextLayout`) and the text shrinks to the line it broke on. It gets a step
 * smaller at least, as the phone can draw letters wider than estimated ("Bold text" on Android).
 *
 * @param fitted May change, as when the room is measured; the text stays as small as a broken word made it.
 * @param situation What the text is shown in. When it changes, the text starts from `fitted` again.
 */
export function useUnbroken(text: string, variant: TextRole, fitted: number, situation: string): { scale: number; onTextLayout: (event: TextLayoutEvent) => void } {
  const key = `${text}|${situation}`
  const [shrunk, setShrunk] = useState<{ key: string; scale: number } | null>(null)
  const scale = shrunk?.key === key ? Math.min(shrunk.scale, fitted) : fitted
  return {
    scale,
    onTextLayout: ({ nativeEvent: { lines } }) => {
      const room = scale > 1 ? brokenAt(text, lines) : null
      if (room !== null) setShrunk({ key, scale: Math.max(1, Math.min(scaleThatFits(text, variant, room, scale), scale - STEP)) })
    },
  }
}

/** The width of the first line that ends inside a word, or null when every word is whole. */
function brokenAt(text: string, lines: readonly { text: string; width: number }[]): number | null {
  let end = 0
  for (const line of lines) {
    const words = line.text.trim()
    const start = text.indexOf(words, end)
    if (start < 0) return null
    end = start + words.length
    if (/[\p{L}\p{N}]$/u.test(words) && /^[\p{L}\p{M}\p{N}]/u.test(text.slice(end))) return line.width
  }
  return null
}
