import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { useSharedLabelSize } from '@/components/ui/use-shared-label-size'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

export type SegmentOption<T extends string> = { value: T; label: string }

/**
 * A choice between a small, fixed set of views — Month | Year, Active | Archived.
 *
 * Mirrors web's `TabsList` / `TabsTrigger` (`components/ui/tabs.tsx`): a muted
 * track (`bg-muted h-10 p-1 rounded-md`), each segment `px-3 py-1.5 text-sm
 * font-medium`, the selected one lifted onto the canvas (`bg-background
 * text-foreground shadow-xs`), the rest muted ink. No violet: web spends no
 * accent here, and neither does this.
 *
 * Every label stays on one line. When one doesn't fit, all of them take the size it fits in.
 *
 * Segments draw at 32pt; `hitSlop` makes each 44pt to the finger.
 * `accessibilityState.selected` announces the state, so colour never carries it alone.
 *
 * @param options      the segments, in order.
 * @param value        the selected option's value.
 * @param onChange     called with the pressed option's value.
 * @param accessibilityLabel  names the group ("Period").
 * @param scrollable   for more options than fit: they scroll instead of wrapping.
 * @param size         `sm` draws the track at 36pt to sit beside 36pt buttons in a control row.
 * @param fill         stretches the track to the full width and shares it equally between the
 *                     segments (a flow's Expense | Income | Transfer, a chart's range switch).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  scrollable = false,
  size = 'default',
  fill = false,
  testID,
}: {
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  accessibilityLabel: string
  scrollable?: boolean
  size?: 'default' | 'sm'
  fill?: boolean
  testID?: string
}) {
  const palette = usePalette()
  const [focused, setFocused] = useState<T | null>(null)
  const small = size === 'sm'
  const segmentHeight = small ? SEGMENT_HEIGHT_SMALL : SEGMENT_HEIGHT
  const slop = (themeTokens.touchTarget.minimum - segmentHeight) / 2
  const padding = small ? SEGMENT_PADDING_SMALL : SEGMENT_PADDING
  const [trackWidth, setTrackWidth] = useState(0)
  const { measured, widths, reduced, size: labelSize, measure } = useSharedLabelSize({
    labels: options.map((option) => option.label),
    style: textStyles.metaStrong,
    roomFor: (wanted) => {
      if (trackWidth === 0) return null
      const inner = trackWidth - TRACK_PADDING * 2
      if (fill) return wanted.map(() => inner / wanted.length - padding * 2)
      const natural = wanted.reduce((sum, width) => sum + width + padding * 2, 0)
      // The segments narrow in proportion to their width, each keeping its padding.
      return wanted.map((width) => inner >= natural - 1 ? width : ((width + padding * 2) / natural) * inner - padding * 2)
    },
    testID: testID && `${testID}-measure`,
  })

  const segments = options.map((option, index) => {
    const selected = option.value === value
    return (
      <Pressable
        accessibilityLabel={option.label}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        key={option.value}
        // Vertical only: horizontal slop would overlap the neighbouring segment.
        hitSlop={{ top: slop, bottom: slop }}
        onBlur={() => setFocused(null)}
        onFocus={() => setFocused(option.value)}
        onPress={() => onChange(option.value)}
        style={({ pressed }) => [
          styles.segment,
          !scrollable && styles.segmentShrink,
          small && styles.segmentSmall,
          fill && styles.segmentFill,
          // As wide as with full-size labels: narrower segments would narrow the track, and that the labels again.
          reduced && !fill && { width: widths[index]! + padding * 2 },
          selected
            ? [{ backgroundColor: palette.background }, themeTokens.shadow.xs]
            : { backgroundColor: 'transparent' },
          focused === option.value && { borderWidth: FOCUS_BORDER, borderColor: palette.ring, paddingHorizontal: padding - FOCUS_BORDER },
          pressed && styles.pressed,
        ]}
      >
        <Text
          adjustsFontSizeToFit={!measured}
          align="center"
          minimumFontScale={0.7}
          numberOfLines={1}
          style={[{ color: selected ? palette.foreground : palette.mutedForeground }, reduced && labelSize]}
          variant="metaStrong"
        >
          {option.label}
        </Text>
      </Pressable>
    )
  })

  if (scrollable) {
    return (
      <ScrollView
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="tablist"
        contentContainerStyle={[styles.track, styles.trackScrollable, small && styles.trackSmall, { backgroundColor: palette.muted }]}
        horizontal
        showsHorizontalScrollIndicator={false}
        testID={testID}
      >
        {segments}
      </ScrollView>
    )
  }

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="tablist"
      onLayout={({ nativeEvent }) => setTrackWidth(nativeEvent.layout.width)}
      style={[styles.track, small && styles.trackSmall, { backgroundColor: palette.muted, alignSelf: fill ? 'stretch' : 'flex-start' }]}
      testID={testID}
    >
      {measure}
      {segments}
    </View>
  )
}

const SEGMENT_HEIGHT = 32
const SEGMENT_HEIGHT_SMALL = 28
const SEGMENT_PADDING = themeTokens.spacing[3]
const SEGMENT_PADDING_SMALL = themeTokens.spacing[2]
const TRACK_PADDING = themeTokens.spacing[1]
const FOCUS_BORDER = 2

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    minHeight: themeTokens.size.control,
    padding: TRACK_PADDING,
    borderRadius: themeTokens.radius.md,
  },
  trackScrollable: { maxWidth: undefined },
  trackSmall: { minHeight: themeTokens.size.controlSmall },
  segmentSmall: { minHeight: SEGMENT_HEIGHT_SMALL, paddingHorizontal: SEGMENT_PADDING_SMALL },
  segment: {
    minHeight: SEGMENT_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: SEGMENT_PADDING,
    borderRadius: themeTokens.radius.sm,
  },
  // Long labels or large text: the segments narrow to the screen, so their text shrinks to fit.
  segmentShrink: { flexShrink: 1 },
  segmentFill: { flex: 1, alignItems: 'center' },
  pressed: { opacity: 0.72 },
})
