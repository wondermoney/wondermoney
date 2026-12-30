import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { Card } from '@/components/ui/card'
import { PreviewLabel } from '@/components/ui/preview-label'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/** One boundary around sample data. Keep the label visible beside a wrapping title. */
export function PreviewCard({ title, children, accessibilityLabel }: {
  title: string
  children: ReactNode
  accessibilityLabel?: string
}) {
  const palette = usePalette()
  return (
    <Card accessibilityLabel={accessibilityLabel} style={styles.card}>
      <View style={[styles.head, { borderBottomColor: palette.border }]}>
        <Text style={styles.title} variant="metaStrong">{title}</Text>
        <PreviewLabel />
      </View>
      <View style={styles.body}>{children}</View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { padding: 0 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: themeTokens.spacing[3],
    paddingHorizontal: themeTokens.layout.cardPadding,
    paddingVertical: themeTokens.spacing[3],
    borderBottomWidth: 1,
  },
  title: { flexShrink: 1 },
  body: { padding: themeTokens.layout.cardPadding, gap: themeTokens.spacing[4] },
})
