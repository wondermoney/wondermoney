import { Children, useState } from 'react'
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { useFigureRow } from '@/components/ui/figure-row'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { useLargeText } from '@/components/ui/use-large-text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

export type ListRowProps = {
  /** What the row is scanned by, wrapping to a second line beside a long figure. Foreground 14/500 (web `text-sm font-medium`). */
  title: string
  /** Shows a long title whole, on as many lines as it takes: the name is how the person tells rows apart. */
  fullTitle?: boolean
  /** Puts the figure under a title whose longest word has no room beside it, at the normal text size too. */
  wholeWords?: boolean
  /** Muted 12px lines beneath the title ("Caixa Conta Extracto · Nov 3, 2026"). `null`/`undefined` entries are dropped. */
  meta?: (string | null | undefined)[]
  /** Wraps a long meta line instead of cutting it: for one that holds a figure. */
  wrapMeta?: boolean
  /** Right-aligned figure on the title line — usually `<Amount size="amount">`. */
  figure?: React.ReactNode
  /** A second, smaller right-aligned line under the figure ("≈ €828.00", "Remaining"). */
  figureMeta?: React.ReactNode
  /** Rendered inline with the title. A `<Badge>` belongs here, not in a column. */
  badge?: React.ReactNode
  /** Leading element — an institution logo, an avatar, a category swatch. */
  leading?: React.ReactNode
  /** Any extra content under the meta lines (a progress bar, a review note). */
  children?: React.ReactNode
  /** Controls below the summary. VoiceOver reaches each one independently. */
  actions?: React.ReactNode
  onPress?: () => void
  /** A pressable row that picks one of a list (a statement): tinted and announced as selected. */
  selected?: boolean
  /**
   * Web's row actions menu: a trailing "…" (32pt, 44pt to the finger). The
   * row's own press still opens the row; this opens the menu.
   */
  onMorePress?: () => void
  /** Accessible name for the "…" button ("Actions for Starbucks"). Required with `onMorePress`. */
  moreAccessibilityLabel?: string
  /** Draws the hairline above this row. Set on every row but the first, or use `<List divided>`. */
  separated?: boolean
  /**
   * Both densities share the same 14/500 title and 12pt metadata.
   * Comfortable rows leave an extra 4pt before the metadata.
   */
  density?: 'compact' | 'comfortable'
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
  testID?: string
}

/**
 * One row of a ledger — web's mobile transactions row
 * (`AccountTransactionsTable` `MobileTransactionsList`): name and figure on
 * the first line, the "…" menu at the end, muted meta lines beneath, `py-3`,
 * hairline between rows. The row restructures on a phone; it never shrinks.
 * With large text a figure goes under the name when both don't fit (`useFigureRow`).
 */
export function ListRow({
  title,
  fullTitle = false,
  wholeWords = false,
  meta,
  wrapMeta = false,
  figure,
  figureMeta,
  badge,
  leading,
  children,
  actions,
  onPress,
  selected,
  onMorePress,
  moreAccessibilityLabel,
  separated = false,
  density = 'compact',
  accessibilityLabel,
  style,
  testID,
}: ListRowProps) {
  const comfortable = density === 'comfortable'
  const palette = usePalette()
  const [pressed, setPressed] = useState(false)
  const lines = (meta ?? []).filter((line): line is string => Boolean(line))
  const titleLine = useFigureRow(title, 'metaStrong', 0, wholeWords)
  const metaLine = useFigureRow(lines.join(' '), 'label')
  // A meta line often ends in a date or a figure, which large text would cut.
  const wrapLines = useLargeText() || wrapMeta

  const content = (
    <>
      <View style={[styles.titleRow, titleLine.row]}>
        <View style={[styles.titleGroup, titleLine.name]}>
          <Text numberOfLines={fullTitle ? undefined : 2} style={styles.title} variant="metaStrong">
            {title}
          </Text>
          {badge}
        </View>
        {figure ? <View style={[styles.figure, titleLine.figure]}>{figure}</View> : null}
      </View>
      {lines.length > 0 || figureMeta ? (
        <View style={[styles.metaRow, comfortable && styles.comfortable, metaLine.row]}>
          <View style={[styles.metaLines, metaLine.name]}>
            {lines.map((line, index) => (
              <Text key={index} numberOfLines={wrapLines ? undefined : 1} tone="muted" variant="label">
                {line}
              </Text>
            ))}
          </View>
          {figureMeta ? <View style={[styles.figure, metaLine.figure]}>{figureMeta}</View> : null}
        </View>
      ) : null}
      {children}
    </>
  )

  const summary = onPress ? (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={actions ? styles.summaryTarget : styles.main}
      testID={testID}
    >
      {content}
    </Pressable>
  ) : (
    <View accessibilityLabel={accessibilityLabel} accessible style={actions ? undefined : styles.main} testID={testID}>
      {content}
    </View>
  )

  // Keep the summary, inline controls, leading checkbox and trailing menu
  // separate. An accessible parent swallows its buttons on iOS.
  return (
    <View
      style={[
        styles.row,
        separated && { borderTopWidth: 1, borderTopColor: palette.border },
        style,
        (pressed || selected) && { backgroundColor: palette.muted },
      ]}
    >
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      {actions ? (
        <View style={styles.main}>
          {summary}
          {actions}
        </View>
      ) : summary}
      {onMorePress ? (
        <Pressable
          accessibilityLabel={moreAccessibilityLabel ?? title}
          accessibilityRole="button"
          hitSlop={6}
          onPress={onMorePress}
          style={({ pressed: morePressed }) => [styles.more, morePressed && { backgroundColor: palette.accent }]}
        >
          <Icon color={palette.foreground} name="more-horizontal" />
        </Pressable>
      ) : null}
    </View>
  )
}

/**
 * The container a run of `ListRow`s sits in: on the canvas, hairlines between
 * rows, no card. `divided` draws the hairlines for you (web `divide-y`);
 * `ruled` adds web's ledger bottom rule (`border-b`).
 */
export function List({
  children,
  divided = false,
  ruled = false,
  style,
  testID,
}: {
  children: React.ReactNode
  divided?: boolean
  ruled?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const palette = usePalette()
  return (
    <View
      style={[styles.list, ruled && { borderBottomWidth: 1, borderBottomColor: palette.border }, style]}
      testID={testID}
    >
      {divided
        ? Children.toArray(children).map((child, index) => (
              <View key={index} style={index > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : null}>
                {child}
              </View>
            ))
        : children}
    </View>
  )
}

/**
 * The month that opens a run of ledger rows ("October 2025") — web's
 * `LedgerMonthLabel` line, 14/600 foreground. Pass `separated` on every
 * group after the first for the heavier month rule web draws.
 *
 * `variant="heading"` is the calm-structure month: an 18/600 heading with
 * space above it instead of a rule (pass `first` on the opening group so it
 * doesn't start with a gap).
 */
export function ListGroupHeading({
  title,
  separated = false,
  variant = 'line',
  first = false,
  testID,
}: {
  title: string
  separated?: boolean
  variant?: 'line' | 'heading'
  first?: boolean
  testID?: string
}) {
  const palette = usePalette()
  if (variant === 'heading') {
    return (
      <View style={[styles.heading, first && styles.headingFirst]} testID={testID}>
        <Text accessibilityRole="header" variant="heading">
          {title}
        </Text>
      </View>
    )
  }
  return (
    <View style={[styles.group, separated && { borderTopWidth: 1, borderTopColor: palette.border }]} testID={testID}>
      <Text accessibilityRole="header" style={styles.groupTitle} variant="metaStrong">
        {title}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  list: { width: '100%' },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: themeTokens.spacing[3],
  },
  leading: { justifyContent: 'center', alignSelf: 'center', paddingVertical: themeTokens.spacing[3] },
  // `minWidth: 0` lets the title wrap instead of pushing the figure off
  // the right edge — the flex default of `auto` would size to the content.
  // The row's padding lives here so the pressable itself is the 44pt target.
  // A row with one line sits level with its mark.
  main: { flex: 1, alignSelf: 'stretch', justifyContent: 'center', minWidth: 0, minHeight: themeTokens.touchTarget.minimum, paddingVertical: themeTokens.spacing[3] },
  summaryTarget: { justifyContent: 'center', minHeight: themeTokens.touchTarget.minimum },
  comfortable: { marginTop: themeTokens.spacing[1] },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  // A badge that does not fit beside the name goes under it: squeezed, the name breaks inside a word.
  titleGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[2], rowGap: themeTokens.spacing[1] },
  title: { flexShrink: 1 },
  figure: { alignItems: 'flex-end' },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  metaLines: { gap: 2 },
  more: {
    width: 32,
    height: 32,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: themeTokens.radius.md,
  },
  group: { paddingTop: themeTokens.spacing[3], paddingBottom: themeTokens.spacing[1] },
  groupTitle: { fontWeight: '600' },
  heading: { paddingTop: themeTokens.spacing[8], paddingBottom: themeTokens.spacing[1] },
  headingFirst: { paddingTop: themeTokens.spacing[4] },
})
