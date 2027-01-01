import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'

import { useFieldBlurred } from '@/components/ui/field-focus'
import { Icon } from '@/components/ui/icon'
import { Modal } from '@/components/ui/modal'
import { useReportOverlay } from '@/components/ui/open-overlays'
import { Text } from '@/components/ui/text'
import { useTitleFit } from '@/components/ui/use-title-fit'
import { themeTokens, type Palette } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * The on-demand explanation that replaced the always-on subtitle.
 *
 * The web half left the supporting sentence in place, reasoning that "Accounts
 * overview" may be the first time a Portuguese or Spanish customer meets the
 * concept. That argument is about a desktop layout with room to spare — on a
 * 375px column the sentence cost a third of the first screenful, on 30 screens,
 * and the tab bar has already named the destination. The explanation stays
 * available; it stops being mandatory furniture.
 */
function HelpControl({ helpText, showLabel }: { helpText: string; showLabel: boolean }) {
  const palette = usePalette()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  useReportOverlay(open)
  const shown = useFieldBlurred(open)

  // Web's help hint: a 14pt circle-help glyph and "Help" in muted 12px
  // (`components/ui/help-hint.tsx`). The explanation opens on demand.
  return (
    <>
      <Pressable
        accessibilityLabel={helpText}
        accessibilityRole="button"
        hitSlop={12}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.helpControl,
          focused && { borderWidth: 2, borderColor: palette.ring },
          pressed && { opacity: 0.72 },
        ]}
      >
        <Icon color={palette.mutedForeground} name="circle-help" size={14} />
        {showLabel ? (
          <Text tone="muted" variant="label">
            {t('navigation.help', { defaultValue: 'Help' })}
          </Text>
        ) : null}
      </Pressable>
      <Modal animationType="fade" onRequestClose={() => setOpen(false)} transparent visible={shown}>
        <Pressable onPress={() => setOpen(false)} style={[styles.backdrop, { backgroundColor: palette.scrim }]}>
          <View
            style={[
              styles.sheet,
              { backgroundColor: palette.popover, borderColor: palette.border },
              themeTokens.shadow.overlay,
            ]}
          >
            <Text variant="body">{helpText}</Text>
          </View>
        </Pressable>
      </Modal>
    </>
  )
}

const TITLE_LINES = 3

export type PageHeaderProps = {
  title: string
  /**
   * As-of time, result count, sync state. Not a description — this is the
   * provenance slot, and it is the only muted line the header may carry.
   */
  provenance?: string
  /** Explanation, shown on demand behind web's "(?) Help" hint. */
  helpText?: string
  /** Show the word "Help" beside the glyph (default). `false` is web's icon-only hint (Portfolios). */
  helpLabel?: boolean
  /**
   * Web's page description, muted 14px under the title — only where web shows
   * one (Goals: "Set aside budgeted money for future plans."). Not a subtitle
   * by another name: if web's page has none, pass none.
   */
  description?: string
  /** Status chip(s) inline with the title. */
  badge?: React.ReactNode
  /**
   * The page's controls, stacked full-width under the title as web does at
   * phone width (`flex-col gap-2`): a `SelectTrigger`, then `Button block`s.
   */
  actions?: React.ReactNode
  /**
   * One line telling the person what this form does. **Flow family only** —
   * create, edit and import screens.
   *
   * This is not the subtitle by another name, and the line between them is
   * whether the copy changes what the user *does*. On a list, "Balances and
   * payment context for each loan" is furniture: it says the same thing every
   * visit and the list below already shows it. On a form, "Upload a broker
   * statement (CSV)" tells you which file to pick. The first is banned; the
   * second is part of stating the decision the screen is asking for.
   *
   * If you are reaching for this on a Ledger or Overview screen, you want
   * `provenance` or `helpText`.
   */
  instruction?: string
  /** Auxiliary controls such as the period, filters or overflow menu. */
  action?: React.ReactNode
  /** Visible, labelled action for the page. Wraps with its controls at narrow widths. */
  primaryAction?: React.ReactNode
  testID?: string
  /**
   * @deprecated The header is declarative — a supporting sentence under the
   * title is not part of the system. Accepted so the pre-port call sites keep
   * compiling; **ignored**. Move the text to `helpText`, or delete it.
   */
  subtitle?: string
  /** @deprecated read from the colour scheme now; accepted and ignored. */
  palette?: Palette
}

/**
 * The shared 16/500 title row with its help hint, optional description and
 * provenance, and the page's controls stacked beneath.
 */
export function PageHeader({
  title,
  provenance,
  instruction,
  helpText,
  helpLabel = true,
  description,
  badge,
  action,
  primaryAction,
  actions,
  testID,
}: PageHeaderProps) {
  const fit = usePageTitleFit(title)
  return (
    <View style={[styles.header, actions ? styles.withActions : null]} testID={testID}>
      <View style={styles.header}>
      <View onLayout={fit.onLayout} style={styles.titleRow}>
        <View style={[styles.titleGroup, fit.larger && styles.titleGroupWraps]}>
          <Text accessibilityRole="header" onTextLayout={fit.text.onTextLayout} variant="title" numberOfLines={fit.text.numberOfLines} style={[styles.title, fit.text.style]}>
            {title}
          </Text>
          {badge}
          {helpText ? <HelpControl helpText={helpText} showLabel={helpLabel} /> : null}
        </View>
        <TitleActions action={action} primaryAction={primaryAction} />
      </View>
      {description ? (
        <Text tone="muted" variant="meta">
          {description}
        </Text>
      ) : null}
      {provenance ? (
        <Text tone="muted" variant="label">
          {provenance}
        </Text>
      ) : null}
      {instruction ? (
        <Text style={styles.instruction} tone="muted" variant="body">
          {instruction}
        </Text>
      ) : null}
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  )
}

/**
 * The header for a screen that is *about one object* — a holding, an asset, a
 * portfolio, a loan, a goal.
 *
 * The distinction from `PageHeader` is worth stating plainly, because it is the
 * line that decides whether a muted line under a title is allowed:
 *
 * - A **page subtitle** explains the screen — "Your connected accounts". It is
 *   furniture, it says the same thing on every visit, and it is banned.
 * - An **object descriptor** is data — "Apple Inc. · Stock". It changes per
 *   object, it is the answer to "which one am I looking at", and it stays.
 *
 * The object's own identity leads: the symbol or name is the title, the
 * descriptor sits beneath it in muted ink, and any status is a badge inline
 * with the title rather than a colour somewhere else on the screen.
 */
export function ObjectHeader({
  eyebrow,
  title,
  descriptor,
  badge,
  figure,
  action,
  primaryAction,
  leading,
  testID,
}: {
  /** The object's mark (`EntityMark`) before the title: an account's institution, a ticker's logo. */
  leading?: React.ReactNode
  /** What kind of object this is. Muted, sentence case. */
  eyebrow?: string
  title: string
  /** The object's own descriptor — data, not an explanation of the screen. */
  descriptor?: string
  /** Status, inline with the title. */
  badge?: React.ReactNode
  /** The headline figure, if the object has one. */
  figure?: React.ReactNode
  action?: React.ReactNode
  /** Visible, labelled action for the page. Wraps with its controls at narrow widths. */
  primaryAction?: React.ReactNode
  testID?: string
}) {
  const fit = usePageTitleFit(title)
  return (
    <View style={styles.header} testID={testID}>
      {eyebrow ? (
        <Text tone="muted" variant="label">
          {eyebrow}
        </Text>
      ) : null}
      {/* A labelled action may need its own line. Icon controls alone never do: the title and its
          badges wrap beside them. */}
      <View onLayout={primaryAction ? fit.onLayout : undefined} style={[styles.objectTitleRow, primaryAction ? null : styles.objectTitleRowFixed]}>
        <View onLayout={primaryAction ? undefined : fit.onLayout} style={[styles.objectTitleGroup, primaryAction ? null : styles.objectTitleGroupFixed]}>
          {leading}
          <Text accessibilityRole="header" onTextLayout={fit.text.onTextLayout} numberOfLines={TITLE_LINES} style={[styles.title, fit.text.style]} variant="title">
            {title}
          </Text>
          {badge}
        </View>
        <TitleActions action={action} primaryAction={primaryAction} />
      </View>
      {descriptor ? (
        <Text numberOfLines={2} tone="muted" variant="meta">
          {descriptor}
        </Text>
      ) : null}
      {figure}
    </View>
  )
}

/**
 * The title's room is the page's width until the header is laid out. It can be a name somebody typed,
 * with an address or an IBAN in it.
 */
function usePageTitleFit(title: string) {
  const { width } = useWindowDimensions()
  return useTitleFit(title, width - 2 * themeTokens.layout.screenPadding, TITLE_LINES)
}

function TitleActions({ action, primaryAction }: Pick<PageHeaderProps, 'action' | 'primaryAction'>) {
  if (!action && !primaryAction) return null
  return <View style={styles.titleActions}>{action}{primaryAction}</View>
}

const styles = StyleSheet.create({
  header: { gap: themeTokens.spacing[1] },
  withActions: { gap: themeTokens.spacing[4] },
  actions: { gap: themeTokens.spacing[2] },
  instruction: { marginTop: themeTokens.spacing[1] },
  // Wraps so the action drops under the title instead of being pushed past the
  // right edge when a long title (or pt/es copy, or 200% type) fills the row.
  titleRow: {
    minHeight: themeTokens.touchTarget.minimum,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: themeTokens.spacing[3],
    rowGap: themeTokens.spacing[2],
  },
  titleGroup: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], flexShrink: 1, maxWidth: '100%' },
  // With larger text the badge and the help go under the title, which needs the width for its words.
  titleGroupWraps: { flexWrap: 'wrap' },
  titleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: themeTokens.spacing[1],
    maxWidth: '100%',
  },
  objectTitleRow: {
    minHeight: themeTokens.touchTarget.minimum,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: themeTokens.spacing[3],
    rowGap: themeTokens.spacing[2],
  },
  objectTitleGroup: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], maxWidth: '100%', flexShrink: 1, flexWrap: 'wrap' },
  objectTitleRowFixed: { flexWrap: 'nowrap', alignItems: 'flex-start' },
  objectTitleGroupFixed: { flex: 1, minHeight: themeTokens.touchTarget.minimum, alignContent: 'center' },
  title: { flexShrink: 1 },
  helpControl: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: themeTokens.spacing[1],
    minHeight: 24,
    paddingHorizontal: 2,
    borderRadius: themeTokens.radius.sm,
  },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: themeTokens.spacing[6],
  },
  sheet: {
    borderWidth: 1,
    borderRadius: themeTokens.radius.xl,
    padding: themeTokens.spacing[6],
    maxWidth: 340,
  },
})
