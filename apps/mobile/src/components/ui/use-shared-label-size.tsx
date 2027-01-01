import { type ReactElement, useState } from 'react'
import { StyleSheet, Text, type TextStyle, useWindowDimensions, View } from 'react-native'

type LabelStyle = TextStyle & Readonly<{ fontSize: number; lineHeight: number }>

/**
 * One size for the labels of a bar or a switch: full size while each fits its own room, else the
 * size the tightest one fits in. Fitted each on its own, they came out different.
 *
 * Draw `measure` in the bar (it takes no space and is not read out), and until `measured` let the
 * labels fit themselves; after that Android would shrink a label that fits already once more.
 *
 * @param style    the labels at full size, in the heaviest weight they are drawn in.
 * @param roomFor  the width each label may take, given the widths they want; null while unknown.
 */
export function useSharedLabelSize({ labels, style, roomFor, testID }: {
  labels: readonly string[]
  style: LabelStyle
  roomFor: (widths: readonly number[]) => readonly number[] | null
  testID?: string
}): { measured: boolean; widths: readonly number[]; reduced: boolean; size: { fontSize: number; lineHeight: number }; measure: ReactElement } {
  const { fontScale, scale } = useWindowDimensions()
  const [known, setKnown] = useState<Readonly<Record<string, number>>>({})
  const widths = labels.map((label) => known[label] ?? 0)
  const rooms = labels.every((label) => label in known) ? roomFor(widths) : null
  const fits = rooms ? Math.min(1, ...rooms.map((room, index) => room / widths[index]!)) : 1
  // Android rounds the drawn size up to a whole pixel, so it is one pixel less than the ratio asks for.
  const factor = fits < 1 ? fits - 1 / (style.fontSize * fontScale * scale) : 1

  return {
    measured: rooms !== null,
    widths,
    reduced: factor < 1,
    size: { fontSize: style.fontSize * factor, lineHeight: style.lineHeight * factor },
    measure: (
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.measure} testID={testID}>
        {labels.map((label) => (
          <Text
            key={label}
            numberOfLines={1}
            onLayout={({ nativeEvent }) => {
              const { width } = nativeEvent.layout
              setKnown((before) => before[label] === width ? before : { ...before, [label]: width })
            }}
            style={style}
          >
            {label}
          </Text>
        ))}
      </View>
    ),
  }
}

const styles = StyleSheet.create({
  // Drawn nowhere, and each as wide as its own text.
  measure: { position: 'absolute', top: 0, left: 0, width: 1000, opacity: 0, alignItems: 'flex-start' },
})
