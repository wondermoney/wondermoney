import { StyleSheet, useWindowDimensions, type ViewStyle } from 'react-native'

import { longestWordWidth, type TextRole } from './text-width'

/**
 * The layout of a name with its figure at the end of the line. With text larger than normal, a
 * figure that leaves no room for the name's longest word goes under it, still at the line's end:
 * squeezed, the name breaks inside a word. At the normal size the two share the line, unless
 * `anySize` says otherwise.
 *
 * The name's room is a `width`, as React Native keeps the first `flexBasis` (or `flex: 1`) a box had:
 * after a change of text size with the page open, the figure ran off the screen. So a name's own
 * style may not set either.
 *
 * @param inset What the name's own box takes beside its words, for a name inside a button.
 * @param anySize For names that come from a bank, such as a merchant's, whose words can be long.
 */
export function useFigureRow(name: string, variant: TextRole, inset = 0, anySize = false): { row: ViewStyle | null; name: ViewStyle; figure: ViewStyle } {
  const { fontScale } = useWindowDimensions()
  if (fontScale <= 1 && !anySize) return { row: null, name: styles.name, figure: styles.figure }
  return {
    row: styles.wrap,
    name: { flexGrow: 1, flexShrink: 1, width: Math.ceil(longestWordWidth(name, variant, fontScale) + inset) },
    figure: styles.wrapFigure,
  }
}

const styles = StyleSheet.create({
  // `minWidth: 0` lets the name wrap instead of pushing the figure off the right edge.
  name: { flexGrow: 1, flexShrink: 1, width: 0, minWidth: 0 },
  figure: { flexShrink: 0 },
  wrap: { flexWrap: 'wrap', rowGap: 2 },
  // On its own line it may still be too long, and then shrinks to it.
  wrapFigure: { flexShrink: 1, maxWidth: '100%', marginLeft: 'auto' },
})
