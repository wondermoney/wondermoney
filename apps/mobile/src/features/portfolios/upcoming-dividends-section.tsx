import { upcomingDividends } from '@wondermoney/shared/portfolio-figures'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { DateBlock } from '@/components/ui/date-block'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { themeTokens } from '@/theme/tokens'

import { SectionStatus } from './portfolio-sections'
import type { PortfolioCalendarDto } from './portfolios-contract'
import type { HoldingViewModel } from './portfolios-view-model'
import type { PortfolioResourceState } from './use-portfolio-resource'

/**
 * Web's `PortfolioCalendar`: the next dividends of what is held. A server with no source of
 * dividends answers with an empty list, so `available` false says that instead of "none". A lookup
 * that failed reads as an error, and one that failed for some holdings only says so with the rest.
 */
export function UpcomingDividendsSection({ calendar, available, holdings = [], locale, onRetry }: { calendar: PortfolioResourceState<PortfolioCalendarDto>; available: boolean; /** Logos for the assets held. */ holdings?: readonly HoldingViewModel[]; locale: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  const rows = calendar.status === 'loaded' ? upcomingDividends(calendar.data.dividends) : []
  const checked = calendar.status === 'loaded' ? calendar.data.dividendsStatus : undefined
  return (
    <Section title={t('portfolioSections.upcoming.title')} variant="open" testID="portfolio-upcoming">
      {available ? (
        <SectionStatus onRetry={onRetry} state={checked === 'failed' ? { status: 'error' } : calendar}>
          {() => (
            <View style={styles.content}>
              {rows.length > 0 ? (
                <List divided>
                  {rows.map((row, index) => (
                    <ListRow
                      accessibilityLabel={[row.symbol, t('portfolioSections.upcoming.dividend'), formatTransactionDate(row.date, locale)].join(', ')}
                      density="comfortable"
                      key={`${row.symbol}-${row.date}-${index}`}
                      leading={<View style={styles.dated}><DateBlock date={transactionDisplayDate(row.date)} /><EntityMark {...assetMark(row.symbol, holdings.find(({ symbol }) => symbol === row.symbol)?.logoUrl)} /></View>}
                      meta={[t('portfolioSections.upcoming.dividend')]}
                      testID="portfolio-upcoming-dividend"
                      title={row.symbol}
                    />
                  ))}
                </List>
              ) : checked === 'partial' ? null : <Text tone="muted" variant="meta">{t('portfolioSections.upcoming.empty')}</Text>}
              {checked === 'partial' ? (
                <View style={styles.partial}>
                  <Text accessibilityRole="alert" tone="muted" variant="meta">{t(rows.length > 0 ? 'portfolioSections.upcoming.partial' : 'portfolioSections.upcoming.emptyPartial')}</Text>
                  {onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : null}
                </View>
              ) : null}
            </View>
          )}
        </SectionStatus>
      ) : <Text tone="muted" variant="meta">{t('portfolioSections.upcoming.unavailable')}</Text>}
    </Section>
  )
}

const styles = StyleSheet.create({
  content: { gap: themeTokens.spacing[3] },
  partial: { alignItems: 'flex-start', gap: themeTokens.spacing[2] },
  dated: { flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3] },
})
