import { StyleSheet, View } from 'react-native'

import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * Web's `LeadProgress`: how far along the page's main figure is, as one bar under it (a loan paid
 * down, a goal filled). `start` and `end` say in words what the bar draws.
 */
export function LeadProgress({ value, start, end, testID }: {
  /** 0 to 100. */
  value: number
  start: React.ReactNode
  end?: React.ReactNode
  testID?: string
}) {
  const palette = usePalette()
  const width = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0))
  return (
    <View style={styles.block}>
      <View accessible={false} style={[styles.track, { backgroundColor: palette.border }]}>
        <View style={[styles.fill, { width: `${width}%`, backgroundColor: palette.chart1 }]} testID={testID} />
      </View>
      <View style={styles.captions}>
        <Text tone="muted" variant="meta">{start}</Text>
        {end ? <Text tone="muted" variant="meta">{end}</Text> : null}
      </View>
    </View>
  )
}

/** A figure inside a caption: mono, in foreground ink. */
export function CaptionFigure({ children }: { children: string }) {
  return <Text variant="amount">{children}</Text>
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  block: { gap: spacing[3] },
  track: { height: 16, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  captions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing[6], rowGap: spacing[1] },
})
