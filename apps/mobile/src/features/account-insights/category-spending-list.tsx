import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { EntityMark } from '@/components/ui/entity-mark'
import { List, ListRow } from '@/components/ui/list-row'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { translateCategoryName } from '@/lib/formatters/category-name'
import { useMoneyLabel } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'

import type { CategoryRow } from './insights-view-model'

/**
 * Spending by category (web's `AccountsCategorySpending`): each category's mark, name, share and
 * amount. A share is of `total`, the period's whole spending; without it (an older server), of
 * the rows shown.
 */
export function CategorySpendingList({ rows, currency, locale, completeness, total: periodTotal }: { rows: readonly CategoryRow[]; currency: string | null; locale: string; completeness?: AmountsCompleteness; total?: number }) {
  const { t } = useTranslation()
  const moneyLabel = useMoneyLabel()
  const note = <UnconvertedAmountsNote completeness={completeness} testID="category-spending-unconverted" />
  if (rows.length === 0) {
    return (
      <View>
        <Text style={styles.empty} tone="muted" variant="meta">{t('accountsOverview.emptyCategorySpending')}</Text>
        {note}
      </View>
    )
  }
  const total = periodTotal ?? rows.reduce((sum, row) => sum + Math.abs(row.amount), 0)
  return (
    <View>
      <List divided>
        {rows.map((row, index) => {
          const share = total > 0 ? Math.abs(row.amount) / total : 0
          const name = translateCategoryName(row.name, t, row.isSystemCategory)
          const percent = formatShare(share, locale)
          const rowCurrency = row.currency ?? completeness?.currencyCode ?? currency
          return (
            <ListRow
              accessibilityLabel={[name, percent, moneyLabel(Math.abs(row.amount), { locale, currency: rowCurrency })].join(', ')}
              density="comfortable"
              figure={(
                <View style={styles.figures}>
                  <Text tone="muted" variant="amountSmall">{percent}</Text>
                  <View style={styles.amount}><Amount currency={rowCurrency} locale={locale} size="amountBase" value={Math.abs(row.amount)} /></View>
                </View>
              )}
              key={`${row.id}-${index}`}
              leading={<EntityMark {...(row.icon ? { icon: { name: row.icon, bgColor: row.bgColor, textColor: row.textColor } } : { glyph: 'tag' })} />}
              title={name}
            />
          )
        })}
      </List>
      {note}
    </View>
  )
}

function formatShare(value: number, locale: string) {
  try {
    return formatNumber(value, locale, { style: 'percent' })
  } catch {
    return `${Math.round(value * 100)}%`
  }
}

const styles = StyleSheet.create({
  empty: { paddingVertical: themeTokens.spacing[2] },
  // Wide enough for thousands, so the shares line up.
  amount: { minWidth: 96, alignItems: 'flex-end' },
  figures: { flexDirection: 'row', alignItems: 'baseline', gap: themeTokens.spacing[4] },
})
