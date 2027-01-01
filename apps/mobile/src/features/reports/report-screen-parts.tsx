import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { BackControl } from '@/components/ui/back-control'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { Icon, IconIllustration, type IconName } from '@/components/ui/icon'
import { formatNumber } from '@/lib/formatters/number-format'

import { LinkedFigure, ReportFigureLink } from './report-figure-link'
import type { ReportCategoryMarks } from './report-filter-options'

export type Palette = (typeof themeTokens.colors)[keyof typeof themeTokens.colors]

/**
 * One report as a section of the page, web's `ReportCard`: a hairline above its heading, the
 * export button at the heading's end, the report's own figure under it, then the content.
 *
 * `description` is for a report whose title does not say how it counts, not for describing it.
 */
export function ReportSection({
  title,
  description,
  action,
  summary,
  children,
  testID,
}: {
  title: string
  description?: string
  /** The export button. */
  action?: React.ReactNode
  /** The report's figure and trend, or its own controls. */
  summary?: React.ReactNode
  children: React.ReactNode
  testID?: string
}) {
  const palette = usePalette()
  return (
    <View style={[styles.section, { borderTopColor: palette.border }]} testID={testID}>
      <View style={styles.sectionHead}>
        <ReportSectionTitle action={action} title={title} />
        {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
        {summary ? <View style={styles.sectionSummary}>{summary}</View> : null}
      </View>
      {children}
    </View>
  )
}

/** A section's heading with its export button at the end, whose failure takes a line of its own under both. */
export function ReportSectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <View style={styles.sectionTitle}>
      <Text accessibilityRole="header" style={styles.flexCell} variant="heading">{title}</Text>
      {action}
    </View>
  )
}

/** The loading placeholder inside a section (web `ReportLoadingSkeleton`): muted blocks, no spinner. */
export function ReportSectionLoading({ label }: { label: string; palette?: Palette }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.sectionLoading}>
      {[140, 90, 240].map((width, index) => (
        <View key={index} style={[styles.skeleton, { width, maxWidth: '100%', backgroundColor: palette.muted }]} />
      ))}
    </View>
  )
}

/**
 * Web's `ReportEmptyState` pairs a decorative illustration with a title,
 * muted supporting text and an optional action.
 */
export function ReportEmptyState({ icon, title, description, action }: { icon: IconName; title: string; description: string; action?: React.ReactNode }) {
  const palette = usePalette()
  return (
    <View style={styles.state}>
      <IconIllustration color={palette.mutedForeground} name={icon} />
      <View style={styles.stateText}>
        <Text accessibilityRole="header" align="center" variant="bodyStrong">{title}</Text>
        <Text align="center" tone="muted" variant="label">{description}</Text>
      </View>
      {action}
    </View>
  )
}

/** Web's `ReportErrorState`: the empty state's shape plus an outline "Retry". */
export function ReportSectionFailure({ invalid = false, onRetry }: { invalid?: boolean; onRetry: () => void | Promise<void>; message?: string; palette?: Palette }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.state}>
      <IconIllustration color={palette.mutedForeground} name="alert-circle" />
      <View style={styles.stateText}>
        <Text align="center" variant="bodyStrong">{t(invalid ? 'reports.invalidTitle' : 'reports.errorTitle')}</Text>
        <Text accessibilityRole="alert" align="center" tone="muted" variant="label">
          {t(invalid ? 'reports.invalidMessage' : 'reports.errorMessage')}
        </Text>
      </View>
      <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />
    </View>
  )
}

/**
 * A 32pt icon-only ghost control (web `size-8` ghost icon button), muted ink,
 * reaching the 44pt floor through `hitSlop`. The label is for screen readers.
 */
/**
 * `tone="foreground"` is web's ghost Button (foreground ink, lucide stroke 2:
 * the reports reset); the default muted ink is the CSV export's.
 */
export function ReportIconButton({ icon, label, onPress, loading = false, testID, tone = 'muted' }: { icon: IconName; label: string; onPress: () => void | Promise<void>; loading?: boolean; testID?: string; tone?: 'muted' | 'foreground' }) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  const slop = (themeTokens.touchTarget.minimum - 32) / 2
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: loading, busy: loading }}
      disabled={loading}
      hitSlop={slop}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={() => void onPress()}
      style={({ pressed }) => [
        styles.iconButton,
        focused && { borderWidth: 2, borderColor: palette.ring },
        pressed && { backgroundColor: palette.muted },
        loading && styles.inert,
      ]}
      testID={testID}
    >
      {loading ? <ActivityIndicator color={palette.mutedForeground} size="small" /> : <Icon color={tone === 'foreground' ? palette.foreground : palette.mutedForeground} name={icon} size={themeTokens.size.icon} />}
    </Pressable>
  )
}

/**
 * Web's `ExportCsvButton`: icon-only (`FileDown`), "Export CSV" as its accessible name.
 * `errorMessage` is for a list that is not a report.
 */
export function ReportExportButton({ status, onExport, errorMessage }: { status: 'idle' | 'exporting' | 'error'; onExport: () => void | Promise<void>; errorMessage?: string; palette?: Palette }) {
  const { t } = useTranslation()
  return (
    <>
      <ReportIconButton
        icon="file-down"
        label={t(status === 'exporting' ? 'reports.exporting' : 'reports.exportCsv')}
        loading={status === 'exporting'}
        onPress={onExport}
      />
      {status === 'error' ? (
        <Text accessible accessibilityRole="alert" tone="destructive" variant="label" style={styles.exportError}>
          {errorMessage ?? t('reports.exportError')}
        </Text>
      ) : null}
    </>
  )
}

/**
 * Web's `ReportTrendIndicator`. Two separate questions: the chevron and the
 * sign say which way the figure moved, the colour says whether that is good
 * (`direction`). A flat value is muted with a dash.
 */
export function ReportTrend({ value, percentage, label, direction = 'positive-is-up' }: { value: number; percentage?: number | null; label?: string; direction?: 'positive-is-up' | 'positive-is-down' }) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const flat = value === 0
  const rising = value > 0
  const good = direction === 'positive-is-up' ? value > 0 : value < 0
  const color = flat ? palette.mutedForeground : good ? palette.successText : palette.destructiveText
  const text = label ?? t(flat ? 'reports.trend.flat' : rising ? 'reports.trend.up' : 'reports.trend.down')
  // U+2212, the real minus, so signed figures align in Geist Mono.
  const signed = percentage === undefined || percentage === null
    ? undefined
    : `${flat ? '' : rising ? '+' : '−'}${formatNumber(Math.abs(percentage) / 100, locale, { style: 'percent', maximumFractionDigits: 2 })}`
  return (
    <View accessible accessibilityLabel={`${text} ${signed ?? ''}`.trim()} style={styles.trend}>
      <View style={styles.trendWords}>
        <Icon color={color} name={flat ? 'minus' : rising ? 'chevron-up' : 'chevron-down'} />
        <Text variant="metaStrong" style={[styles.shrink, { color }]}>{text}</Text>
      </View>
      {signed !== undefined ? <Text variant="amount" style={{ color }}>{signed}</Text> : null}
    </View>
  )
}

export type ReportTableColumn = Readonly<{ key: string; label: string; align?: 'left' | 'right'; /** The column's share of the width, 1 unless set. */ weight?: number }>
export type ReportTableRow = Readonly<{
  key: string
  accessibilityLabel: string
  cells: Readonly<Record<string, React.ReactNode>>
}>

/**
 * Web's `SimpleTable` at phone width, for a list of up to three columns: a muted header row
 * (14/500 muted), rows split by a hairline, no outer border.
 */
export function ReportTable({ columns, rows, testID }: { columns: readonly ReportTableColumn[]; rows: readonly ReportTableRow[]; testID?: string }) {
  const palette = usePalette()
  const cellStyle = (column: ReportTableColumn, index: number) => [
    styles.cell, styles.flexCell,
    index === 0 && styles.firstCell, index === columns.length - 1 && styles.lastCell,
    column.weight ? { flexGrow: column.weight } : null, column.align === 'right' && styles.right,
  ]
  return (
    <View style={styles.fill} testID={testID}>
      <View style={[styles.row, { backgroundColor: palette.muted }]}>
        {columns.map((column, index) => (
          <View key={column.key} style={cellStyle(column, index)}>
            <Text align={column.align ?? 'left'} tone="muted" variant="metaStrong">{column.label}</Text>
          </View>
        ))}
      </View>
      {rows.map((row) => (
        <View key={row.key} accessible accessibilityLabel={row.accessibilityLabel} style={[styles.row, { borderTopWidth: 1, borderTopColor: palette.border }]}>
          {columns.map((column, index) => {
            const cell = row.cells[column.key]
            return (
              <View key={column.key} style={cellStyle(column, index)}>
                {typeof cell === 'string' ? <Text align={column.align ?? 'left'} variant="meta">{cell}</Text> : cell}
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

export type ReportCardField = Readonly<{ key: string; label: string; value: React.ReactNode; /** Takes the whole width, above the pairs. */ wide?: boolean; /** Opens the transactions behind the figure, which `linkLabel` then names. */ onPress?: (() => void) | null; linkLabel?: string }>
export type ReportCardRow = Readonly<{
  key: string
  accessibilityLabel: string
  title: string
  /** The category's icon. */
  mark?: React.ReactNode
  /** Beside the title: "Over budget". */
  note?: React.ReactNode
  /** Muted lines under the title. */
  caveats?: readonly string[]
  fields: readonly ReportCardField[]
  /** A part of the row above it: a subcategory. */
  nested?: boolean
}>

/**
 * A table too wide for a phone, web's `mobileCards`: each row is its name, then its figures under
 * their own labels, two to a line. Nothing scrolls sideways out of sight.
 *
 * A row reads as one element, unless a figure of it opens something: each part is then its own.
 */
export function ReportCardRows({ rows, testID }: { rows: readonly ReportCardRow[]; testID?: string }) {
  const palette = usePalette()
  return (
    <View testID={testID}>
      {rows.map((row, index) => {
        const whole = !row.fields.some((field) => field.onPress)
        return (
          <View
            key={row.key}
            accessible={whole}
            accessibilityLabel={whole ? row.accessibilityLabel : undefined}
            style={[styles.card, row.nested && styles.nestedCard, index === 0 ? styles.firstCard : { borderTopWidth: 1, borderTopColor: palette.border }]}
          >
            <View style={styles.cardTitle}>
              {row.mark}
              <Text style={styles.shrink} variant="metaStrong">{row.title}</Text>
              {row.note}
            </View>
            {(row.caveats ?? []).map((caveat) => <Text key={caveat} tone="muted" variant="label">{caveat}</Text>)}
            <View style={styles.cardFields}>
              {row.fields.map((field) => {
                const cell = field.wide ? styles.wideField : styles.halfField
                return field.onPress ? (
                  <ReportFigureLink key={field.key} label={field.linkLabel ?? field.label} onPress={field.onPress} style={[cell, styles.linkedField]} testID={`report-figure-${row.key}-${field.key}`}>
                    <Text tone="muted" variant="label">{field.label}</Text>
                    <LinkedFigure>{field.value}</LinkedFigure>
                  </ReportFigureLink>
                ) : (
                  <View key={field.key} accessible={!whole} style={cell}>
                    <Text tone="muted" variant="label">{field.label}</Text>
                    {field.value}
                  </View>
                )
              })}
            </View>
          </View>
        )
      })}
    </View>
  )
}

/** A category's icon in a report's rows: its own, or web's question mark for spending without one. */
export function ReportCategoryMark({ categoryKey, marks, size = 'md' }: { categoryKey: string; marks?: ReportCategoryMarks; size?: 'md' | 'sm' }) {
  const mark = marks?.get(categoryKey)
  return <EntityMark {...(mark ? { icon: mark } : { glyph: 'tag' as const })} size={size} />
}

const UNCATEGORIZED = 'Uncategorized'

/**
 * Category names as web shows them: the reports endpoints send a system
 * category as its raw key (`CAFE_RESTAURANTS_BARS`), which web translates with
 * the category picker's names ("Cafe, Restaurants & Bars"). Anything else —
 * a person's own category, an account — keeps its name. Spending without a category arrives as
 * the English "Uncategorized", whatever the language.
 */
export function useReportCategoryName() {
  const { t } = useTranslation()
  return useCallback((name: string, isSystemCategory?: boolean) => (
    name === UNCATEGORIZED && isSystemCategory !== false ? t('transactions.uncategorized') : translateCategoryName(name, t, isSystemCategory)
  ), [t])
}

/**
 * A standalone report route (`/reports/<slug>`, kept for deep links): the
 * "← Reports" link, then exactly what the hub shows for that report — the one
 * filter row and the open section.
 */
export function ReportStandalonePage({ title, onBack, refreshing, onRefresh, controls, children }: { /** For a report that has no heading of its own. */ title?: string; onBack: () => void; refreshing: boolean; onRefresh: () => void | Promise<void>; controls: React.ReactNode; children: React.ReactNode }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}
      >
        <View style={styles.page}>
          <BackControl destination={t('navigation.reports')} fallback="/reports" onPress={onBack} />
          {title ? <PageHeader title={title} /> : null}
          {controls}
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  )
}

export const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  reports: { gap: themeTokens.spacing[8] },
  section: { gap: themeTokens.spacing[6], borderTopWidth: 1, paddingTop: themeTokens.spacing[6] },
  sectionHead: { gap: themeTokens.spacing[2] },
  sectionTitle: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[3] },
  sectionSummary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[2] },
  sectionLoading: { width: '100%', gap: themeTokens.spacing[3] },
  skeleton: { height: 72, borderRadius: themeTokens.radius.lg },
  state: { alignItems: 'center', justifyContent: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[6], paddingVertical: themeTokens.spacing[8] },
  stateText: { maxWidth: 320, gap: themeTokens.spacing[1], alignItems: 'center' },
  iconButton: { width: 32, height: 32, borderRadius: themeTokens.radius.md, alignItems: 'center', justifyContent: 'center' },
  inert: { opacity: 0.5 },
  exportError: { flexBasis: '100%' },
  // With large text the percentage goes under its words instead of off the screen.
  trend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: themeTokens.spacing[1], maxWidth: '100%' },
  trendWords: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1], flexShrink: 1 },
  fill: { width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center' },
  // 8 between two columns and at the edges.
  cell: { paddingHorizontal: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[2] },
  firstCell: { paddingLeft: themeTokens.spacing[2] },
  lastCell: { paddingRight: themeTokens.spacing[2] },
  flexCell: { flex: 1 },
  shrink: { flexShrink: 1 },
  card: { gap: themeTokens.spacing[2], paddingVertical: themeTokens.spacing[4] },
  firstCard: { paddingTop: 0 },
  nestedCard: { marginLeft: themeTokens.spacing[4] },
  cardTitle: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: themeTokens.spacing[2] },
  // Its label stays level with the label of a figure beside it that opens nothing.
  linkedField: { justifyContent: 'flex-start' },
  cardFields: { flexDirection: 'row', flexWrap: 'wrap', rowGap: themeTokens.spacing[3] },
  wideField: { width: '100%', gap: 2 },
  halfField: { width: '50%', gap: 2, paddingRight: themeTokens.spacing[2] },
  right: { alignItems: 'flex-end' },
})
