import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useFigureRow } from '@/components/ui/figure-row'
import { IconButton } from '@/components/ui/icon-button'
import { Text } from '@/components/ui/text'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { calendarDays, dayTotal, type RecurringAgendaGroup, shiftMonth, weekdayLabels } from './recurring-calendar'
import type { RecurringAgendaEntry } from './recurring-view-model'

const isCurrency = (value: string | null): value is string => value !== null && /^[A-Z]{3}$/.test(value)

/**
 * Web's `RecurringMonthCalendar`: the month as a grid, a dot on every day with a payment (red when
 * one is overdue, amber when one is due), and the chosen day's payments under it.
 */
export function RecurringMonthCalendar({ month, today, selectedDay, groups, loading, unavailable, locale, onSelectDay, onMonthChange, onToday }: Readonly<{
  /** The visible month as `YYYY-MM`; the days as `YYYY-MM-DD`. */
  month: string
  today: string
  selectedDay: string
  groups: readonly RecurringAgendaGroup[]
  loading: boolean
  unavailable: boolean
  locale: string
  onSelectDay: (day: string) => void
  onMonthChange: (month: string) => void
  onToday: () => void
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const formatMoney = useFormatMoney()
  const days = calendarDays(month)
  const byDay = new Map(groups.map((group) => [group.day, group.entries]))
  const selected = byDay.get(selectedDay) ?? []
  const formatDay = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(new Date(`${day}T00:00:00`))
  const monthLabel = formatDay(`${month}-01`, { month: 'long', year: 'numeric' })
  const dayLabel = formatDay(selectedDay, { day: 'numeric', month: 'long', weekday: 'long' })
  const line = useFigureRow(monthLabel, 'metaStrong')
  const dayLine = useFigureRow(dayLabel, 'metaStrong')
  const totalOf = (entries: readonly RecurringAgendaEntry[]) => {
    const total = dayTotal(entries)
    return total && isCurrency(total.currency) ? formatMoney(total.amount, { locale, currency: total.currency }) : t('recurring.paymentCount', { count: entries.length })
  }

  return (
    <View>
      <View style={[styles.monthNav, line.row]}>
        <Text style={line.name} variant="metaStrong">{monthLabel}</Text>
        <View style={[styles.monthNav, line.figure]}>
          <Button label={t('recurring.calendarToday')} onPress={onToday} size="sm" variant="ghost" />
          <IconButton accessibilityLabel={t('recurring.calendarPreviousMonth')} icon="chevron-left" onPress={() => onMonthChange(shiftMonth(month, -1))} />
          <IconButton accessibilityLabel={t('recurring.calendarNextMonth')} icon="chevron-right" onPress={() => onMonthChange(shiftMonth(month, 1))} />
        </View>
      </View>

      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.week}>
        {weekdayLabels(locale).map((label, index) => (
          <Text align="center" key={index} maxFontSizeMultiplier={1.2} numberOfLines={1} style={styles.weekday} tone="muted" variant="label">{label}</Text>
        ))}
      </View>
      {Array.from({ length: days.length / 7 }, (_, week) => (
        <View key={week} style={styles.week}>
          {days.slice(week * 7, week * 7 + 7).map((day) => {
            const entries = byDay.get(day) ?? []
            const inMonth = day.startsWith(`${month}-`)
            const isSelected = day === selectedDay
            const isToday = day === today
            const dot = entries.length === 0
              ? 'transparent'
              : entries.some((entry) => entry.status === 'overdue')
                ? palette.destructiveText
                : entries.some((entry) => entry.status === 'due') ? palette.warningText : palette.primary
            return (
              <Pressable
                accessibilityLabel={[
                  formatDay(day, { day: 'numeric', month: 'long', year: 'numeric' }),
                  isToday ? t('recurring.calendarToday') : null,
                  entries.length > 0 ? t('recurring.paymentCount', { count: entries.length }) : null,
                  entries.length > 0 && dayTotal(entries) ? totalOf(entries) : null,
                ].filter(Boolean).join(', ')}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
                key={day}
                onPress={() => onSelectDay(day)}
                style={({ pressed }) => [styles.day, (isSelected || pressed) && { backgroundColor: palette.accent }]}
                testID={`recurring-day-${day}`}
              >
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[styles.number, isToday && { color: palette.primary }]}
                  tone={inMonth ? 'default' : 'muted'}
                  variant={isToday || (inMonth && entries.length > 0) ? 'metaStrong' : 'meta'}
                >
                  {String(Number(day.slice(8)))}
                </Text>
                {/* Its place is kept on every day, so the numbers line up. */}
                <View style={[styles.dot, { backgroundColor: dot }]} />
              </Pressable>
            )
          })}
        </View>
      ))}

      <View style={[styles.selected, { borderTopColor: palette.border }]}>
        <View style={[styles.between, dayLine.row]}>
          <Text accessibilityRole="header" style={dayLine.name} variant="metaStrong">{dayLabel}</Text>
          {!loading && !unavailable && selected.length > 1 ? <Text style={dayLine.figure} tone="muted" variant="meta">{totalOf(selected)}</Text> : null}
        </View>
        {loading ? (
          <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('recurring.calendarLoading')}</Text>
        ) : unavailable ? (
          <Text tone="muted" variant="meta">{t('recurring.calendarUnavailable')}</Text>
        ) : selected.length === 0 ? (
          <Text tone="muted" variant="meta">{t('recurring.calendarEmptyDay')}</Text>
        ) : selected.map((entry) => <DayEntry entry={entry} key={entry.key} locale={locale} />)}
      </View>
    </View>
  )
}

function DayEntry({ entry, locale }: { entry: RecurringAgendaEntry; locale: string }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const line = useFigureRow(entry.name, 'meta')
  return (
    <View style={[styles.between, line.row]}>
      <View style={[styles.name, line.name, line.row]}>
        <Text numberOfLines={1} style={styles.shrink} variant="meta">{entry.name}</Text>
        {entry.installment ? (
          <Text accessibilityLabel={t('installments.badgeLabel', { number: entry.installment.number, total: entry.installment.count })} tone="muted" variant="amountSmall">
            {`${entry.installment.number}/${entry.installment.count}`}
          </Text>
        ) : null}
        <OccurrenceBadge status={entry.status} />
      </View>
      <Text style={line.figure} variant="amount">{entry.amount === null || !isCurrency(entry.currency) ? '—' : formatMoney(entry.amount, { locale, currency: entry.currency })}</Text>
    </View>
  )
}

/** Web's occurrence badge: paid is neutral, due amber, overdue red, projected quiet. */
function OccurrenceBadge({ status }: { status: RecurringAgendaEntry['status'] }) {
  const { t } = useTranslation()
  if (status === 'unknown') return null
  const tone: BadgeTone = status === 'overdue' ? 'destructive' : status === 'due' ? 'warning' : status === 'paid' ? 'secondary' : 'outline'
  return <Badge label={t(`recurring.occurrenceStatus.${status}`)} tone={tone} />
}

const { radius, spacing, touchTarget } = themeTokens

const styles = StyleSheet.create({
  monthNav: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, paddingVertical: spacing[2] },
  // Grows with the text, so a day's dot never ends up beside the number of the next week.
  day: { flex: 1, minHeight: touchTarget.minimum, alignItems: 'center', justifyContent: 'center', gap: spacing[1], borderRadius: radius.md },
  number: { fontVariant: ['tabular-nums'] },
  dot: { width: 6, height: 6, borderRadius: 3 },
  selected: { borderTopWidth: 1, marginTop: spacing[4], paddingTop: spacing[4], gap: spacing[3] },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  name: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  shrink: { flexShrink: 1 },
})
