import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { Card } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * A section head and its content.
 *
 * `variant="ruled"` is web's `RuledSection` (`components/ui/RuledSection.tsx`):
 * a neutral hairline, 24pt to the 18/600 heading and 24pt to the content. The
 * default `plain` keeps the head without the rule (older call sites).
 *
 * `variant="open"` is the calm-structure section: no rule at all, a 20/600
 * head in full foreground and 16pt to the content. The screen separates open
 * sections with a 32pt gap. Pilot screens (Home) use it; the
 * other screens keep `ruled` until they move over.
 *
 * @param title   sentence case, `section` role. Never uppercase, never tracked.
 * @param action  one trailing control ("See all"), not a row of them.
 * @param aside   muted 14px text at the head's end (web `aside`), e.g. a count.
 * @param variant `ruled` | `plain` (default) | `open`.
 */
export function Section({
  title,
  action,
  aside,
  variant = 'plain',
  children,
  style,
  testID,
}: {
  title?: string
  action?: React.ReactNode
  aside?: string
  variant?: 'ruled' | 'plain' | 'open'
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const palette = usePalette()
  const ruled = variant === 'ruled'
  const open = variant === 'open'
  return (
    <View
      style={[styles.section, ruled && [styles.ruled, { borderTopColor: palette.border }], open && styles.open, style]}
      testID={testID}
    >
      {title || action || aside ? (
        <View style={styles.head}>
          {title ? (
            <Text accessibilityRole="header" variant={open ? 'heading' : 'section'} style={styles.title}>
              {title}
            </Text>
          ) : (
            <View style={styles.title} />
          )}
          {aside ? (
            <Text tone="muted" variant="meta">
              {aside}
            </Text>
          ) : null}
          {action}
        </View>
      ) : null}
      {children}
    </View>
  )
}

/**
 * A small heading inside a section or card — web's `SectionHeader`
 * (`text-sm font-medium`) — with an optional trailing control.
 */
export function SectionHeading({ title, action, testID }: { title: string; action?: React.ReactNode; testID?: string }) {
  return (
    <View style={styles.head} testID={testID}>
      <Text accessibilityRole="header" style={styles.title} variant="metaStrong">
        {title}
      </Text>
      {action}
    </View>
  )
}

/** The same neutral hairline separates rows, stats and sections. */
export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  const palette = usePalette()
  return <View accessible={false} style={[{ height: 1, backgroundColor: palette.border }, style]} />
}

/**
 * The empty state: a realistic, data-forward preview of what will be here,
 * plus the one action that fills it.
 *
 * Not an illustration. An empty state that shows the shape of the real thing
 * teaches the screen; a drawing of a box teaches nothing, and empty states are
 * where every significant defect in the web half hid.
 */
export function EmptyState({
  title,
  message,
  preview,
  action,
  testID,
}: {
  title: string
  message?: string
  preview?: React.ReactNode
  action?: React.ReactNode
  testID?: string
}) {
  // A sample has its own frame. Keep the title and action on the page above it.
  const Container = preview ? View : Card
  return (
    <Container style={styles.empty} testID={testID}>
      <Text accessibilityRole="header" variant="section">
        {title}
      </Text>
      {message ? (
        <Text variant="body" tone="muted">
          {message}
        </Text>
      ) : null}
      {action}
      {preview}
    </Container>
  )
}

const styles = StyleSheet.create({
  section: { gap: themeTokens.layout.sectionGap },
  open: { gap: themeTokens.spacing[4] },
  ruled: { borderTopWidth: 1, paddingTop: themeTokens.spacing[6], gap: themeTokens.spacing[6] },
  head: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: themeTokens.spacing[3],
  },
  title: { flexShrink: 1 },
  empty: { gap: themeTokens.spacing[3] },
})
