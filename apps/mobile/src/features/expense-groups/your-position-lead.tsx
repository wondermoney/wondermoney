import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import type { ExpenseGroupDto } from './expense-groups-contract'
import { balanceStanding, yourTotals } from './expense-groups-view-model'

/**
 * Web's `YourPositionLead`: where the reader stands across `groups`, one of them or all: what they
 * are owed less what they owe. Currencies are never added together, so with several each gets its
 * own figure. Nothing when the reader is in none of them.
 */
export function YourPositionLead({ groups, locale }: { groups: readonly ExpenseGroupDto[]; locale: string }) {
  const { t } = useTranslation()
  if (!groups.some((group) => group.members.some((member) => member.isYou))) return null
  const label = (net: number, currency: string) => {
    const standing = balanceStanding(net, currency)
    return t(standing === 'settled' ? 'expenseGroups.settledUp' : standing === 'owed' ? 'expenseGroups.owedLabel' : 'expenseGroups.owesLabel')
  }
  const totals = yourTotals(groups)

  if (totals.length > 1) {
    return (
      <View style={styles.lead} testID="your-position">
        <Text tone="muted" variant="meta">{t('expenseGroups.yourBalance')}</Text>
        <LeadStats>
          {totals.map(({ currencyCode, net }) => <LeadStat currency={currencyCode} key={currencyCode} label={label(net, currencyCode)} locale={locale} value={Math.abs(net)} />)}
        </LeadStats>
      </View>
    )
  }

  const total = totals[0]
  const currency = total?.currencyCode ?? groups[0]!.currencyCode
  return (
    <View style={styles.lead} testID="your-position">
      <View style={styles.figure}>
        <HeadlineFigure currency={currency} locale={locale} value={Math.abs(total?.net ?? 0)} />
        <Text tone="muted" variant="meta">{label(total?.net ?? 0, currency)}</Text>
      </View>
      {/* Both sides are worth showing only when the figure is one less the other. */}
      {total && total.owed > 0 && total.owes > 0 ? (
        <LeadStats>
          <LeadStat currency={currency} label={t('expenseGroups.owedLabel')} locale={locale} value={total.owed} />
          <LeadStat currency={currency} label={t('expenseGroups.owesLabel')} locale={locale} value={total.owes} />
        </LeadStats>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  lead: { gap: themeTokens.spacing[5] },
  figure: { gap: themeTokens.spacing[1] },
})
