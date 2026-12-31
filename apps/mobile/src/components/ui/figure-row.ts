import { StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

type Role = keyof typeof themeTokens.typography.scale

/** What a letter needs of its font size, a little over Geist's own average. */
const letterWidth = (letter: string) => (/[mw]/i.test(letter) ? 0.95 : /\p{Lu}/u.test(letter) ? 0.76 : 0.6)

/** Where a line can break: the spaces Intl puts inside an amount hold it together as one word. */
const BREAKING_SPACE = /[^\S\u00a0\u202f]+/

/** The width the longest word of a text needs, so it is never broken inside. */
export function longestWordWidth(text: string, variant: Role): number {
  const { fontSize } = themeTokens.typography.scale[variant]
  return Math.max(...text.split(BREAKING_SPACE).map((word) => [...word].reduce((width, letter) => width + letterWidth(letter), 0))) * fontSize
}

/**
 * The layout of a name with its figure at the end of the line. With text larger than normal, a
 * figure that leaves no room for the name's longest word goes under it, still at the line's end:
 * squeezed, the name breaks inside a word. At the normal size the two always share the line.
 *
 * @param inset What the name's own box takes beside its words, for a name inside a button.
 */
export function useFigureRow(name: string, variant: Role, inset = 0): { row: ViewStyle | null; name: ViewStyle; figure: ViewStyle } {
  const { fontScale } = useWindowDimensions()
  if (fontScale <= 1) return { row: null, name: styles.name, figure: styles.figure }
  return {
    row: styles.wrap,
    name: { flexGrow: 1, flexShrink: 1, flexBasis: Math.ceil(longestWordWidth(name, variant) * fontScale + inset) },
    figure: styles.wrapFigure,
  }
}

const styles = StyleSheet.create({
  // `minWidth: 0` lets the name wrap instead of pushing the figure off the right edge.
  name: { flex: 1, minWidth: 0 },
  figure: { flexShrink: 0 },
  wrap: { flexWrap: 'wrap', rowGap: 2 },
  // On its own line it may still be too long, and then shrinks to it.
  wrapFigure: { flexShrink: 1, maxWidth: '100%', marginLeft: 'auto' },
})
