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

/** What one broken word leaves of a text's size at least. */
const SMALLEST_SHARE = 0.9

/**
 * The text scale to draw a text at, starting from the one it should fit in. If a word breaks all the
 * same, the phone says so (`onTextLayout`) and the text shrinks towards the widest line, until no word is
 * broken. It gets a step smaller each time at least, as the phone can draw letters wider than estimated
 * ("Bold text" on Android), and a tenth at most, as Android can break a word well before the end of its line.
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
      if (scale <= 1 || !breaksAWord(text, lines)) return
      const room = Math.max(...lines.map((line) => line.width))
      const smaller = Math.min(scaleThatFits(text, variant, room, scale), scale - STEP)
      setShrunk({ key, scale: Math.max(1, smaller, scale * SMALLEST_SHARE) })
    },
  }
}

/** Whether a line ends inside a word. */
function breaksAWord(text: string, lines: readonly { text: string }[]): boolean {
  let end = 0
  for (const line of lines) {
    const words = line.text.trim()
    const start = text.indexOf(words, end)
    if (start < 0) return false
    end = start + words.length
    if (/[\p{L}\p{N}]$/u.test(words) && /^[\p{L}\p{M}\p{N}]/u.test(text.slice(end))) return true
  }
  return false
}
