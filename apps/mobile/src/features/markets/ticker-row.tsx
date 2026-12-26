import { unitPriceDigits } from '@wondermoney/shared/budget-recurrence'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'

import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { Text } from '@/components/ui/text'
import { formatPercentagePoints } from '@/lib/formatters/financial'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { formatCloseDate, signPrefix, type WatchlistRow } from './markets-view-model'

/**
 * One ticker in a list: its mark, the name with the symbol under it (the symbol alone when no name
 * is known), and the price with its day change. Without a live price it shows the last close and
 * says which day it is from. `action` is the control at the end (the watchlist's star).
 */
export function TickerRow({ row, name, separated, onPress, action }: {
  row: WatchlistRow
  /** Shown until the quote names the company itself. */
  name?: string
  separated: boolean
  onPress: () => void
  action?: React.ReactNode
}) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [focused, setFocused] = useState(false)
  const formatMoney = useFormatMoney()
  const quote = row.quoteStatus === 'loaded' ? row.quote : null
  const lastClose = quote && quote.price === null ? row.lastClose ?? null : null
  const price = quote?.price ?? lastClose?.close ?? null
  const changePercent = quote?.changePercent ?? lastClose?.changePercent ?? null
  const change = quote?.change ?? null
  const shownName = quote?.name ?? name ?? null
  // In the listing's currency; with none known (null), the bare number rather than a guessed symbol.
  const currency = quote?.currency ?? null
  // The change takes the price's decimals, so the two read alike.
  const money = (value: number) => formatMoney(value, { locale, currency, ...unitPriceDigits(price ?? value, currency) })
  const priceText = price === null ? null : money(price)
  const changeText = change === null
    ? null
    : `${signPrefix(change)}${money(change)}${changePercent === null ? '' : ` (${formatPercentagePoints(changePercent, locale, { maximumFractionDigits: 2 })})`}`
  // Web shows the day change as a signed percentage beside a "1D" period label.
  const dayChange = changePercent !== null
    ? formatPercentagePoints(changePercent, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : change !== null ? `${signPrefix(change)}${money(change)}` : null
  const direction = changePercent ?? change ?? 0
  const changeTone = direction > 0 ? 'success' : direction < 0 ? 'destructive' : 'muted'
  const closeText = lastClose ? t('watchlist.lastCloseOn', { date: formatCloseDate(lastClose.date, locale) }) : null
  const label = [row.symbol, shownName, priceText, changeText ?? dayChange, closeText, row.quoteStatus === 'error' ? t('watchlist.marketDataUnavailable') : null].filter(Boolean).join(', ')

  return (
    <View
      testID={`watchlist-row-${row.symbol}`}
      style={[styles.row, separated && { borderTopWidth: 1, borderTopColor: palette.border }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onPress={onPress}
        style={({ pressed }) => [styles.main, focused && [styles.focused, { borderColor: palette.ring }], pressed && styles.pressed]}
      >
        <EntityMark {...assetMark(row.symbol, row.logoUrl)} testID={`watchlist-mark-${row.symbol}`} />
        <View style={styles.identity}>
          <Text numberOfLines={1} variant="metaStrong">{shownName ?? row.symbol}</Text>
          {shownName ? <Text numberOfLines={1} tone="muted" variant="amountSmall">{row.symbol}</Text> : null}
        </View>
        <View style={styles.quote}>
          {row.quoteStatus === 'loading' ? (
            <ActivityIndicator accessibilityLabel={t('watchlist.loading')} color={palette.primary} size="small" />
          ) : row.quoteStatus === 'error' ? (
            <Text align="right" tone="muted" variant="label">{t('watchlist.marketDataUnavailable')}</Text>
          ) : priceText === null && dayChange === null ? (
            <Text align="right" tone="muted" variant="label">{t('watchlist.liveQuoteUnavailable')}</Text>
          ) : (
            <>
              <Text align="right" tone={priceText ? 'default' : 'muted'} variant="amount">{priceText ?? '—'}</Text>
              {dayChange ? (
                <View style={styles.change}>
                  <Text tone="muted" variant="label">{t('watchlist.period1d')}</Text>
                  <Text accessibilityLabel={`${t('watchlist.changeDay')}: ${dayChange}`} tone={changeTone} variant="amountSmall">{dayChange}</Text>
                </View>
              ) : null}
              {closeText ? <Text align="right" tone="muted" variant="label">{closeText}</Text> : null}
            </>
          )}
        </View>
      </Pressable>
      {action}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[1] },
  main: { flex: 1, minWidth: 0, minHeight: themeTokens.touchTarget.minimum, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingVertical: themeTokens.spacing[3] },
  identity: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.72 },
  focused: { borderWidth: 2, borderRadius: themeTokens.radius.md },
  quote: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '50%', gap: 2 },
  change: { flexDirection: 'row', alignItems: 'baseline', gap: themeTokens.spacing[1] },
})
