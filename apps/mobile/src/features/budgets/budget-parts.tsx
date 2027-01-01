import { zeroIfUnshown } from '@wondermoney/shared/budget-recurrence'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { BackControl } from '@/components/ui/back-control'
import { Icon } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { PageHeader } from '@/components/ui/page-header'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { EntityMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { measureGeometry, type BudgetCategoryViewModel, type BudgetPlanTotals } from './budgets-view-model'

export type BudgetView = 'month' | 'year'

/**
 * The budget detail head in the calm structure: back, then the budget's mark and name with
 * one title-row glyph for the secondary actions (the linked accounts,
 * editing the details). With two of them the glyph is ⋮ and opens a menu; with one it is that
 * action's own glyph, so a single action never costs an extra tap. Under the title one
 * control row: `lead` (the month navigator or the year) on the left and the Month | Year
 * segmented control on the right, then the `figure` they decide (what is left to spend). The
 * app keeps its month and year routes (deep links) and the segmented control moves between them.
 */
export function BudgetDetailHeader({
  name,
  description,
  accountCount,
  primaryAction,
  view,
  period,
  lead,
  figure,
  onBack,
  onManageAccounts,
  onEdit,
  onChangeView,
  personal = false,
  disabled = false,
}: {
  name: string
  /** The person's own note on the budget, as web shows it. */
  description?: string | null
  /** A viewer opens current links even when the displayed period had none. */
  accountCount: number | null
  primaryAction?: React.ReactNode
  view: BudgetView
  /** The month or year `lead` shows. With large text the switch goes under it when it has no room. */
  period: string
  /** The left of the control row: the month navigator, or the year. */
  lead?: React.ReactNode
  /** The headline figure block, under the control row. */
  figure?: React.ReactNode
  onBack: () => void
  onManageAccounts?: () => void
  /** Edit the budget's details; listed with the linked accounts on the title row. */
  onEdit?: () => void
  onChangeView?: (view: BudgetView) => void
  /** A personal budget, which only its creator sees: labelled beside the name. */
  personal?: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)
  const control = useFigureRow(period.replaceAll(' ', '\u00a0'), 'bodyStrong', view === 'month' ? NAVIGATOR_INSET : 0)
  const accountsLabel = accountCount === null ? t('budgetAccounts.title')
    : accountCount === 0 ? t('budgetMonth.linkAccount') : t('budgetMonth.accountsLinked', { count: accountCount })
  const actions = [
    ...(onManageAccounts ? [{ value: 'accounts' as const, label: accountsLabel, icon: 'link' as const, run: onManageAccounts }] : []),
    ...(onEdit ? [{ value: 'edit' as const, label: t('budgetMonth.edit'), icon: 'pencil' as const, run: onEdit }] : []),
  ]
  const single = actions.length === 1 ? actions[0]! : null
  const titleAction = single ? (
    <IconButton
      accessibilityLabel={single.label}
      disabled={disabled}
      icon={single.icon}
      onPress={single.run}
      testID={single.value === 'accounts' ? 'budget-accounts-linked' : 'budget-edit'}
    />
  ) : actions.length > 1 ? (
    <IconButton accessibilityLabel={t('common.moreActions')} disabled={disabled} icon="more-horizontal" onPress={() => setMenuOpen(true)} testID="budget-more" />
  ) : undefined
  return (
    <View style={styles.header}>
      <View style={styles.titleBlock}>
        <BackControl disabled={disabled} fallback="/budgets" onPress={onBack} />
        <View style={styles.titleRow}>
          <EntityMark glyph="pie-chart" />
          <View style={styles.titleMain}>
            <PageHeader primaryAction={primaryAction} action={titleAction} badge={personal ? <Badge label={t('budgets.personal')} tone="outline" /> : undefined} title={name} />
          </View>
        </View>
      </View>
      {description ? <Text tone="muted" variant="meta">{description}</Text> : null}
      {lead || onChangeView ? (
        <View style={[control.row, styles.controlRow]}>
          <View style={control.row ? control.name : styles.controlLead}>{lead}</View>
          {onChangeView ? (
            // The control aligns itself to the top; the view centres it on the period.
            <View style={control.figure}>
              <SegmentedControl
                accessibilityLabel={t('budgetMonth.viewByLabel')}
                onChange={(next) => { if (!disabled && next !== view) onChangeView(next) }}
                options={[{ value: 'month', label: t('budgetMonth.month') }, { value: 'year', label: t('budgetMonth.year') }]}
                size="sm"
                value={view}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {figure}
      {actions.length > 1 ? (
        <OptionSheet
          mode="menu"
          onClose={() => setMenuOpen(false)}
          onSelect={(value) => { if (!disabled) actions.find((action) => action.value === value)?.run() }}
          options={actions.map(({ value, label }) => ({ value, label }))}
          title={name}
          visible={menuOpen}
        />
      ) : null}
    </View>
  )
}

/** What the navigator takes beside its month: two arrows, the gaps and the month's own padding. */
const NAVIGATOR_INSET = 2 * (themeTokens.size.controlSmall + themeTokens.spacing[1] + themeTokens.spacing[1])

/** "‹ November 2026 ›": compact 36pt chevron buttons either side of the month. */
export function MonthNavigator({ period, range, onPrevious, onNext, previousDisabled, nextDisabled }: {
  period: string
  /** The days the month covers, under its name, on a second line where one is too narrow; absent for a calendar month. */
  range?: string | null
  onPrevious: () => void
  onNext: () => void
  previousDisabled: boolean
  nextDisabled: boolean
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const slop = (themeTokens.touchTarget.minimum - themeTokens.size.controlSmall) / 2
  const arrow = (name: 'chevron-left' | 'chevron-right', label: string, disabled: boolean, onPress: () => void) => (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={slop}
      onPress={onPress}
      style={({ pressed }) => [styles.arrow, { borderColor: palette.border }, pressed && { backgroundColor: palette.accent }, disabled && styles.disabled]}
    >
      <Icon color={palette.foreground} name={name} size={themeTokens.size.iconSmall} />
    </Pressable>
  )
  return (
    <View style={styles.navigator}>
      {arrow('chevron-left', t('budgetMonth.previousMonth'), previousDisabled, onPrevious)}
      <View accessible accessibilityLabel={range ? t('budgetMonth.periodWithRange', { period, range }) : t('budgetMonth.periodNavigation', { period })} accessibilityRole="header" style={styles.periodBlock}>
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          numberOfLines={1}
          style={styles.period}
          variant="bodyStrong"
        >
          {period}
        </Text>
        {range ? <Text style={styles.range} tone="muted" variant="meta">{range}</Text> : null}
      </View>
      {arrow('chevron-right', t('budgetMonth.nextMonth'), nextDisabled, onNext)}
    </View>
  )
}

/**
 * Web's `Measure` on its own scale: the track is the plan, the fill is spending within it. Past
 * the plan, a foreground tick marks where it ends and the rest is drawn in the destructive ink (web hatches it; the tick and the printed
 * percentage are the non-colour cues here).
 */
export function Measure({ spent, planned, label, testID }: { spent: number; planned: number; label: string; testID?: string }) {
  const palette = usePalette()
  const { plan, fill, over } = measureGeometry(spent, planned, Math.max(spent, planned))
  return (
    <View accessibilityLabel={label} accessibilityRole="image" accessible style={styles.measure} testID={testID}>
      <View style={[styles.measurePart, { width: `${plan}%`, backgroundColor: palette.border }]} />
      <View style={[styles.measurePart, { width: `${fill}%`, backgroundColor: palette.chart1 }]} />
      {over > 0 ? <View style={[styles.measurePart, { left: `${plan}%`, width: `${over}%`, backgroundColor: palette.destructiveText }]} testID={testID ? `${testID}-over` : undefined} /> : null}
      {plan > 0 && over > 0 ? <View style={[styles.tick, { left: `${plan}%`, backgroundColor: palette.foreground }]} /> : null}
    </View>
  )
}

/** Web's `MeasureKey`: what the bar's marks mean, once, under the ledger. */
export function MeasureKey() {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View accessibilityLabel={t('budgetMonth.keyLabel')} style={styles.key}>
      <View style={styles.keyItem}><View style={[styles.keyTick, { backgroundColor: palette.foreground }]} /><Text tone="muted" variant="label">{t('budgetMonth.keyPlan')}</Text></View>
      <View style={styles.keyItem}><View style={[styles.keySwatch, { backgroundColor: palette.chart1 }]} /><Text tone="muted" variant="label">{t('budgetMonth.keySpent')}</Text></View>
      <View style={styles.keyItem}><View style={[styles.keySwatch, { backgroundColor: palette.destructiveText }]} /><Text tone="muted" variant="label">{t('budgetMonth.keyOver')}</Text></View>
    </View>
  )
}

/** Below this a sum of amounts is zero: what floating point leaves of 0.1 + 0.2 - 0.3. */
const ZERO_TOLERANCE = 1e-6

/**
 * Web's `shareOf`: `value` as a share of `base`, or null when there is nothing to be a share of. A
 * base of zero or less (a carried overspend past the plan) gives no share, or one whose sign
 * contradicts the amount.
 */
export const shareOf = (value: number, base: number): number | null => (base > ZERO_TOLERANCE ? value / base : null)

export const formatPercent = (value: number, locale: string) => {
  try {
    return formatNumber(value, locale, { style: 'percent' })
  } catch {
    return `${Math.round(value * 100)}%`
  }
}

/** Stands for the figure in a translated phrase while it is cut around it. */
const SLOT = '\u0001'

/**
 * A phrase in muted words with its figure in mono foreground ink ("€38.89 left", "91% of the plan
 * spent"), wherever the language puts it. Over a limit the whole phrase takes the destructive ink.
 */
export function FigurePhrase({ phrase, figure, over = false, size = 'meta' }: { phrase: (slot: string) => string; figure: string; over?: boolean; size?: 'meta' | 'label' }) {
  const [before = '', after = ''] = phrase(SLOT).split(SLOT)
  return (
    <Text tone={over ? 'destructive' : 'muted'} variant={size}>
      {before}
      <Text tone={over ? 'destructive' : 'default'} variant={size === 'meta' ? 'amount' : 'amountSmall'}>{figure}</Text>
      {after}
    </Text>
  )
}

/** A line's bar, on its own scale, with the share spent at its end. */
export function SpentBar({ line, currency, locale, testID }: { line: BudgetCategoryViewModel; currency: string; locale: string; testID?: string }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const money = (value: number) => formatMoney(value, { locale, currency })
  const share = shareOf(line.spent, line.planned)
  return (
    <View style={styles.bar}>
      <View style={styles.barTrack}>
        <Measure
          label={t('budgetMonth.measureLabel', { name: line.name, spent: money(line.spent), available: money(line.planned) })}
          planned={line.planned}
          spent={line.spent}
          testID={testID}
        />
      </View>
      <Text align="right" style={styles.barShare} tone="muted" variant="amount">{share === null ? '—' : formatPercent(share, locale)}</Text>
    </View>
  )
}

/**
 * Web's `MobileLine`: the category's icon and name with what is left on the right, its bar with
 * the share spent, then "€0.00 of €150.00" with what last month carried and how often it comes
 * when that is not monthly. An overspend carries a warning glyph beside its red ink and sign.
 * Subcategories are indented under their parent; `trailing` is a row's "…" menu.
 */
export function BudgetLine({ category, view, carriedFrom, currency, locale, separated = false, indented = false, extraMeta, trailing, measureTestID, children }: {
  category: BudgetCategoryViewModel
  view: BudgetView
  /** The year before, when the line covers a whole year. */
  carriedFrom?: number
  currency: string
  locale: string
  separated?: boolean
  indented?: boolean
  /** Appended to the meta line, e.g. "4x per year". */
  extraMeta?: string
  trailing?: React.ReactNode
  measureTestID?: string
  children?: React.ReactNode
}) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const head = useFigureRow(category.name, indented ? 'body' : 'bodyStrong')
  const money = (value: number) => formatMoney(value, { locale, currency })
  const remainingLabel = t(view === 'month' ? 'budgetMonth.monthlyRemaining' : 'budgetMonth.annualRemaining')
  return (
    <View style={[styles.line, separated && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }, indented && styles.indented]}>
      <View style={styles.lineRow}>
        <EntityMark icon={{ name: category.icon, bgColor: category.bgColor, textColor: category.textColor }} size={indented ? 'sm' : 'md'} />
        <View style={styles.lineMain}>
          <View style={[styles.lineHead, head.row]}>
            <Text numberOfLines={2} style={head.name} variant={indented ? 'body' : 'bodyStrong'}>{category.name}</Text>
            <View accessibilityLabel={[remainingLabel, money(category.remaining), category.overspent ? t('budgets.overspent') : null].filter(Boolean).join(', ')} accessible style={[styles.left, head.figure]}>
              {category.overspent ? <Icon color={palette.destructiveText} name="alert-triangle" size={14} /> : null}
              <Text numberOfLines={1} tone={category.overspent ? 'destructive' : 'default'} variant="amountBase">{money(category.remaining)}</Text>
            </View>
          </View>
          <SpentBar currency={currency} line={category} locale={locale} testID={measureTestID} />
          <View style={styles.lineMeta}>
            <Text tone="muted" variant="label">{t('budgetPage.spentOf', { spent: money(category.spent), planned: money(category.budgeted) })}</Text>
            <RolledOverLine carriedFrom={carriedFrom} category={category} currency={currency} money={money} testID={`budget-rollover-${category.id}`} />
            <AdjustmentLine category={category} currency={currency} money={money} testID={`budget-adjustment-${category.id}`} />
            {extraMeta ? <Text tone="muted" variant="label">{extraMeta}</Text> : null}
          </View>
        </View>
        {trailing}
      </View>
      {children}
    </View>
  )
}

/**
 * Web's `UnplannedCategories`: those with nothing planned, carried or spent, out of the list's
 * way. Showing them puts them back in it, where a plan can be set.
 */
export function UnplannedCategories({ categories, shown, onToggle }: { categories: readonly BudgetCategoryViewModel[]; shown: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const palette = usePalette()
  return (
    <View style={styles.unplanned} testID="budget-unplanned">
      <View style={styles.unplannedHead}>
        <Text accessibilityRole="header" variant="metaStrong">{t('budgetPage.noPlan')}</Text>
        <Text tone="muted" variant="meta">{t('budgetPage.noPlanCount', { count: categories.length })}</Text>
      </View>
      {shown ? null : (
        <View style={styles.chips}>
          {categories.map((category) => (
            <View key={category.id} style={[styles.chip, { borderColor: palette.border }]}>
              <EntityMark icon={{ name: category.icon, bgColor: category.bgColor, textColor: category.textColor }} size="sm" />
              <Text numberOfLines={1} style={styles.shrink} variant="meta">{category.name}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={styles.unplannedToggle}>
        <Button label={t(shown ? 'budgetPage.noPlanHide' : 'budgetPage.noPlanShow')} onPress={onToggle} size="sm" variant="link" />
      </View>
    </View>
  )
}

/**
 * What last month carried into this line, under its plan: "+€40.00 from last month" or
 * "−€25.00 overspent last month". When the carry rests on spending that could not be converted,
 * a second line says it may be too high (read with the amount, not by a mark alone). Over a whole
 * year, what is carried comes from the year before (`carriedFrom`) and the line names it.
 */
function RolledOverLine({ category, carriedFrom, currency, money, testID }: { category: Pick<BudgetCategoryViewModel, 'rolledOver'> & { rolloverIncomplete?: boolean }; carriedFrom?: number; currency: string; money: (value: number) => string; testID?: string }) {
  const { t } = useTranslation()
  if (zeroIfUnshown(category.rolledOver, currency) === 0) return null
  const overspent = category.rolledOver < 0
  const amount = money(Math.abs(category.rolledOver))
  const text = carriedFrom
    ? t(overspent ? 'budgetMonth.rolledOverOverspentYear' : 'budgetMonth.rolledOverSurplusYear', { amount, year: String(carriedFrom) })
    : t(overspent ? 'budgetMonth.rolledOverOverspent' : 'budgetMonth.rolledOverSurplus', { amount })
  const note = category.rolloverIncomplete ? t(carriedFrom ? 'budgetPage.rolloverIncomplete' : 'budgetMonth.rolledOverIncomplete') : null
  return (
    <View accessibilityLabel={note ? `${text}. ${note}` : text} accessible style={styles.rollover} testID={testID}>
      <Text tone={overspent ? 'destructive' : 'muted'} variant="label">{text}</Text>
      {note ? <Text tone="muted" variant="label">{note}</Text> : null}
    </View>
  )
}

/** Web's `AdjustmentLine`: the amount set for this month (or a year's added up) on top of the plan, apart from what was carried in. */
function AdjustmentLine({ category, currency, money, testID }: { category: Pick<BudgetCategoryViewModel, 'adjustment'>; currency: string; money: (value: number) => string; testID?: string }) {
  const { t } = useTranslation()
  // A year's adjustments can cancel out to a sliver of a cent.
  if (zeroIfUnshown(category.adjustment, currency) === 0) return null
  const amount = money(Math.abs(category.adjustment))
  return <Text testID={testID} tone="muted" variant="label">{category.adjustment < 0 ? t('budgetAdjustment.lineOut', { amount }) : t('budgetAdjustment.lineIn', { amount })}</Text>
}

/**
 * Web's `BudgetOverviewTable` (ledger variant) at phone width: Month and Year (or Year to date
 * and Full year), each with spent, budgeted and remaining (with its share of what it may spend).
 * What the year before carried in and the adjustments are lines under the row that has them.
 */
export function BudgetOverviewTable({ rows, carriedFrom, currency, locale }: {
  rows: readonly { name: string; totals: BudgetPlanTotals }[]
  /** The year before the one shown. */
  carriedFrom: number
  currency: string
  locale: string
}) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const palette = usePalette()
  const money = (value: number) => formatMoney(value, { locale, currency })
  return (
    <View style={[styles.table, { borderTopColor: palette.border }]}>
      <View style={[styles.tableRow, styles.tableGroup, { borderBottomColor: palette.border }]}>
        <Text style={styles.nameCell} tone="muted" variant="meta">{t('budgetMonth.overview')}</Text>
        <Text align="right" style={styles.numCell} tone="muted" variant="meta">{t('budgetMonth.spent')}</Text>
        <Text align="right" style={styles.numCell} tone="muted" variant="meta">{t('budgetMonth.budgeted')}</Text>
        <View style={styles.numCell}>
          <Text align="right" tone="muted" variant="meta">{t('budgetMonth.remaining')}</Text>
          <Text align="right" tone="muted" variant="label">{t('budgetMonth.inPercentage')}</Text>
        </View>
      </View>
      {rows.map(({ name, totals }) => {
        const share = shareOf(totals.remaining, totals.planned)
        const extra = zeroIfUnshown(totals.rolledOver, currency) !== 0 || zeroIfUnshown(totals.adjustment, currency) !== 0
        return (
          <View key={name} style={[styles.tableGroup, { borderBottomColor: palette.border }]}>
            <View
              accessibilityLabel={`${name}, ${t('budgetMonth.spent')} ${money(totals.spent)}, ${t('budgetMonth.budgeted')} ${money(totals.budgeted)}, ${t('budgetMonth.remaining')} ${money(totals.remaining)}`}
              accessible
              style={[styles.tableRow, styles.tableBodyRow]}
            >
              <Text style={[styles.nameCell, styles.semibold]} variant="meta">{name}</Text>
              <Text align="right" style={styles.numCell} variant="amountSmall">{money(totals.spent)}</Text>
              <Text align="right" style={styles.numCell} variant="amountSmall">{money(totals.budgeted)}</Text>
              <View style={styles.numCell}>
                <Text align="right" variant="amountSmall">{money(totals.remaining)}</Text>
                {share !== null ? <Text align="right" tone="muted" variant="amountSmall">({formatPercent(share, locale)})</Text> : null}
              </View>
            </View>
            {extra ? (
              <View style={[styles.lineMeta, styles.tableExtra]}>
                <RolledOverLine carriedFrom={carriedFrom} category={totals} currency={currency} money={money} />
                <AdjustmentLine category={totals} currency={currency} money={money} />
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  header: { gap: themeTokens.spacing[6] },
  titleBlock: { gap: themeTokens.spacing[1] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  titleMain: { flex: 1, minWidth: 0 },
  controlRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', columnGap: themeTokens.spacing[2], rowGap: themeTokens.spacing[2] },
  controlLead: { flexShrink: 1, minWidth: 0 },
  navigator: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1] },
  arrow: {
    width: themeTokens.size.controlSmall,
    height: themeTokens.size.controlSmall,
    borderRadius: themeTokens.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodBlock: { flexShrink: 1 },
  period: { flexShrink: 1, paddingHorizontal: themeTokens.spacing[1] },
  range: { paddingHorizontal: themeTokens.spacing[1] },
  disabled: { opacity: 0.5 },
  measure: { height: 10, minWidth: 64, justifyContent: 'center' },
  measurePart: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: themeTokens.radius.sm },
  tick: { position: 'absolute', top: -3, bottom: -3, width: 2, marginLeft: -1 },
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: themeTokens.spacing[6], rowGap: themeTokens.spacing[2] },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2] },
  keyTick: { width: 2, height: 14 },
  keySwatch: { width: 16, height: 10, borderRadius: themeTokens.radius.sm },
  line: { paddingVertical: themeTokens.spacing[3], gap: themeTokens.spacing[2] },
  indented: { paddingLeft: themeTokens.spacing[6] },
  lineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: themeTokens.spacing[3] },
  lineMain: { flex: 1, minWidth: 0, gap: themeTokens.spacing[2] },
  lineHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  left: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1] },
  lineMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: themeTokens.spacing[2] },
  bar: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
  barTrack: { flex: 1 },
  barShare: { minWidth: 48 },
  unplanned: { gap: themeTokens.spacing[3], paddingTop: themeTokens.spacing[6] },
  unplannedHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: themeTokens.spacing[3] },
  unplannedToggle: { flexDirection: 'row' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  chip: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[2], maxWidth: '100%', borderWidth: 1, borderRadius: themeTokens.radius.lg, paddingVertical: 6, paddingLeft: 6, paddingRight: themeTokens.spacing[3] },
  shrink: { flexShrink: 1 },
  rollover: { gap: 2 },
  semibold: { fontWeight: '600' },
  table: { borderTopWidth: 1 },
  // The name column fits "Jahresbeginn" on a 360pt phone and the others a word of nine letters.
  tableRow: { flexDirection: 'row', alignItems: 'flex-start', gap: themeTokens.spacing[1], paddingVertical: themeTokens.spacing[3] },
  tableGroup: { borderBottomWidth: 1 },
  tableExtra: { paddingBottom: themeTokens.spacing[3] },
  tableBodyRow: { minHeight: 64, alignItems: 'center' },
  nameCell: { flex: 1.27 },
  numCell: { flex: 1 },
})
