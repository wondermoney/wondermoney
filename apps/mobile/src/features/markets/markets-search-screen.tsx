import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { BoxedInput } from '@/components/ui/boxed-input'
import { Button } from '@/components/ui/button'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { IconButton } from '@/components/ui/icon-button'
import { List, ListRow } from '@/components/ui/list-row'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { OptionSheet } from '@/components/ui/sheet'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { textStyles } from '@/theme/typography'
import { usePalette } from '@/theme/use-palette'

import { marketsStyles } from './markets-screen-parts'
import type { SearchResultRow, WatchlistRow } from './markets-view-model'
import { TickerRow } from './ticker-row'

export type MarketsSearchScreenState =
  | { status: 'access-transition' }
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'invalid-response' }
  | { status: 'error' }
  | { status: 'empty' }
  | { status: 'loaded'; rows: readonly SearchResultRow[] }

export type MarketsSearchScreenProps = {
  state: MarketsSearchScreenState
  query: string
  onQueryChange: (value: string) => void
  onRetry: () => void
  onSelectSymbol: (symbol: string) => void
  /** Kept for the failure screens' back link; the Explorer itself is a section tab with no back link. */
  onBack: () => void
  /** Watchlist is a section tab now; kept so the route's wiring stays intact. */
  onOpenWatchlist?: () => void
  onOpenScreener: () => void
  /** Familiar tickers to start from, shown until something is typed. */
  companies?: readonly Readonly<{ name: string; row: WatchlistRow }>[]
}

/**
 * Web's Explorer (`financial-markets/explorer`) before a ticker is picked: the search field, then
 * companies to start from with their price. Picking a result opens the ticker's page.
 */
export function MarketsSearchScreen({ state, query, onQueryChange, onRetry, onSelectSymbol, onBack, onOpenScreener, companies = [] }: MarketsSearchScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  if (state.status === 'access-transition') return null

  const failure = state.status === 'invalid-response' ? 'invalidResponse' : state.status === 'error' ? 'error' : null

  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={[marketsStyles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={marketsStyles.content}>
        <View style={marketsStyles.page}>
          <PageHeader
            action={<IconButton accessibilityLabel={t('common.moreActions')} icon="more-vertical" onPress={() => setMenuOpen(true)} testID="markets-more" />}
            title={t('navigation.explorer')}
          />

          <BoxedInput
            accessibilityLabel={t('marketsSearch.searchLabel')}
            allowFontScaling
            autoCapitalize="none"
            autoCorrect={false}
            onBlur={() => setFocused(false)}
            onChangeText={onQueryChange}
            onFocus={() => setFocused(true)}
            placeholder={t('marketsSearch.placeholder')}
            placeholderTextColor={palette.mutedForeground}
            style={[
              styles.search,
              { color: palette.foreground, borderColor: focused ? palette.ring : palette.input, borderWidth: focused ? 2 : 1 },
            ]}
            value={query}
          />

          {state.status === 'idle' && companies.length > 0 ? (
            <Section testID="explorer-companies" title={t('marketsSearch.companies')} variant="open">
              <View>
                {companies.map(({ name, row }, index) => (
                  <TickerRow key={row.symbol} name={name} onPress={() => onSelectSymbol(row.symbol)} row={row} separated={index > 0} />
                ))}
              </View>
            </Section>
          ) : null}

          {failure ? (
            <View style={styles.emptyGroup}>
              <Text accessibilityRole="header" variant="bodyStrong">{t(`marketsSearch.${failure}.title`)}</Text>
              <Text tone="muted" variant="meta">{t(`marketsSearch.${failure}.message`)}</Text>
              <View style={styles.failureActions}>
                <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />
                <Button label={t('marketsSearch.back')} onPress={onBack} size="sm" variant="ghost" />
              </View>
            </View>
          ) : null}

          {state.status === 'loading' ? (
            <View accessible accessibilityRole="progressbar" accessibilityLabel={t('marketsSearch.loading')} style={styles.loading}>
              {[0, 1, 2].map((key) => (
                <View key={key} style={[styles.skeleton, { backgroundColor: palette.muted }]} />
              ))}
            </View>
          ) : null}

          {state.status === 'empty' ? (
            <View style={styles.emptyGroup}>
              <Text variant="bodyStrong">{t('marketsSearch.emptyTitle')}</Text>
              <Text tone="muted" variant="meta">{t('marketsSearch.empty', { term: query })}</Text>
            </View>
          ) : null}

          {state.status === 'loaded' ? (
            <List divided>
              {state.rows.map((row, index) => (
                <ListRow
                  accessibilityLabel={[row.name, row.symbol, row.exchange].filter(Boolean).join(', ')}
                  key={`${row.symbol}-${index}`}
                  // Search results come from the market-data provider, which sends no logo: the ticker's letters.
                  leading={<EntityMark {...assetMark(row.symbol, null)} />}
                  meta={[[row.name, row.exchange].filter(Boolean).join(' · ') || null]}
                  onPress={() => onSelectSymbol(row.symbol)}
                  title={row.symbol}
                />
              ))}
            </List>
          ) : null}

        </View>
      </FormScrollView>
      {/* Mobile-only: web reaches the screener from elsewhere. It sits behind the title row's
          overflow so it never competes with the search. */}
      <OptionSheet
        mode="menu"
        onClose={() => setMenuOpen(false)}
        onSelect={(value) => { if (value === 'screener') onOpenScreener() }}
        options={[{ value: 'screener', label: t('marketsSearch.screenerLink') }]}
        title={t('common.moreActions')}
        visible={menuOpen}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  search: {
    ...textStyles.input,
    minHeight: themeTokens.size.control,
    borderRadius: themeTokens.radius.md,
    paddingHorizontal: themeTokens.spacing[4],
    paddingVertical: themeTokens.spacing[2],
    backgroundColor: 'transparent',
  },
  loading: { gap: themeTokens.spacing[3] },
  skeleton: { width: '100%', height: 44, borderRadius: themeTokens.radius.md },
  emptyGroup: { gap: themeTokens.spacing[2] },
  failureActions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
