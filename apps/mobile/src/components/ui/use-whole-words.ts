import { useState } from 'react'
import { useWindowDimensions, type TextLayoutEvent, type TextStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

import { scaleThatFits, STEP, type TextRole } from './text-width'

/**
 * Keeps the words of a short text whole with larger text: a word wider than its line makes the whole
 * text smaller, never smaller than at the normal size. At the normal size nothing changes.
 *
 * The room is a guess from the screen's width, so nothing is measured beforehand. If a word breaks all
 * the same, the phone says so (`onTextLayout`) and the text shrinks to the line it broke on. It gets a
 * step smaller at least, as the phone can draw letters wider than estimated ("Bold text" on Android).
 *
 * @param inset What is beside the text on an ordinary page: the page's own edges, an icon, padding.
 * @param crowded Something takes room beside the text for a while. Afterwards it gets its size back.
 */
export function useWholeWords(text: string, variant: TextRole, inset: number, crowded = false): { style?: TextStyle; onTextLayout?: (event: TextLayoutEvent) => void } {
  const { fontScale, width } = useWindowDimensions()
  const key = `${text}|${fontScale}|${width}|${crowded}`
  const [shrunk, setShrunk] = useState<{ key: string; scale: number } | null>(null)
  if (fontScale <= 1) return {}

  const scale = shrunk?.key === key ? shrunk.scale : scaleThatFits(text, variant, width - inset, fontScale)
  const share = scale / fontScale
  const { fontSize, lineHeight } = themeTokens.typography.scale[variant]
  return {
    ...(share < 1 ? { style: { fontSize: fontSize * share, lineHeight: lineHeight * share } } : null),
    onTextLayout: ({ nativeEvent: { lines } }) => {
      const room = brokenAt(text, lines)
      if (room === null || scale === 1) return
      setShrunk({ key, scale: Math.max(1, Math.min(scaleThatFits(text, variant, room, fontScale), scale - STEP)) })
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
