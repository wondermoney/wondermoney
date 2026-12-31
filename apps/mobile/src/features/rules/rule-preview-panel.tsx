import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Text } from '@/components/ui/text'
import { formatTransactionDate } from '@/lib/dates/transaction-date'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { RulePreview } from './rules-contract'
import { previewChanges, type RuleSummaryLookups } from './rules-view-model'

/**
 * What the rule being edited would do, as web's `RulePreviewPanel`: how many of the transactions
 * this member can see it matches and would change, and the most recent of them with their change.
 */
export function RulePreviewPanel({ data, incomplete, checking, failed, notFound, lookups, locale }: {
  data: RulePreview | undefined
  /** The rule can't be previewed yet: a row is missing something. */
  incomplete: boolean
  /** Waiting for the counts of the rule on screen. */
  checking: boolean
  failed: boolean
  /** What to change when something the rule names was not found, as saving says it. */
  notFound: string | null
  lookups: RuleSummaryLookups
  locale: string
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const ready = !incomplete && !checking && !notFound ? data : undefined
  const text = incomplete
    ? t('rules.preview.incomplete')
    : checking
      ? t('rules.preview.loading')
      : notFound ?? (ready
        ? [t('rules.preview.matches', { count: ready.matchCount }), ready.matchCount > 0 ? t('rules.preview.changes', { count: ready.changeCount }) : null].filter(Boolean).join(' · ')
        : t(failed ? 'rules.preview.error' : 'rules.preview.loading'))

  return (
    <View style={[styles.panel, { borderColor: palette.border }]} testID="rule-preview">
      <Text accessibilityRole="header" variant="metaStrong">{t('rules.preview.title')}</Text>
      <Text accessibilityLiveRegion="polite" variant="meta">{text}</Text>
      {ready && ready.matchCount > ready.changeCount ? <Text tone="muted" variant="label">{t('rules.preview.protectedHint')}</Text> : null}
      {ready && ready.transactions.length > 0 ? (
        <View style={styles.sample}>
          <Text tone="muted" variant="label">{t('rules.preview.sample', { count: ready.transactions.length })}</Text>
          {ready.transactions.map((row) => {
            const changes = previewChanges(row.changes, t, lookups)
            return (
              <View accessible key={row.transactionKey} style={[styles.row, { borderTopColor: palette.border }]}>
                <View style={styles.line}>
                  <Text numberOfLines={2} style={styles.name} variant="meta">{row.merchantName ?? row.description ?? '—'}</Text>
                  <Amount currency={row.currency} locale={locale} size="amountSmall" value={row.amount} />
                </View>
                <Text tone="muted" variant="label">
                  {[
                    row.transactionDate ? formatTransactionDate(row.transactionDate, locale) : null,
                    row.accountName,
                    row.merchantName ? row.description : null,
                    row.hidden ? t('rules.preview.hidden') : null,
                  ].filter(Boolean).join(' · ')}
                </Text>
                <Text tone={changes.length > 0 ? 'default' : 'muted'} variant="label">{changes.length > 0 ? changes.join(' · ') : t('rules.preview.noChange')}</Text>
              </View>
            )
          })}
          {ready.matchCount > ready.transactions.length
            ? <Text tone="muted" variant="label">{t('rules.preview.more', { count: ready.matchCount - ready.transactions.length })}</Text>
            : null}
        </View>
      ) : null}
      <Text tone="muted" variant="label">{t('rules.preview.scopeHint')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: themeTokens.radius.md, padding: themeTokens.spacing[4], gap: themeTokens.spacing[1] },
  sample: { marginVertical: themeTokens.spacing[2] },
  row: { borderTopWidth: 1, paddingVertical: themeTokens.spacing[2], marginTop: themeTokens.spacing[1], gap: 2 },
  line: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  name: { flex: 1, minWidth: 0 },
})
