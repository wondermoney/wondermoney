import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { PageHeader } from '@/components/ui/page-header'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { MarketsFailure, MarketsLoading, marketsStyles } from './markets-screen-parts'
import type { WatchlistRow } from './markets-view-model'
import { TickerRow } from './ticker-row'

export type WatchlistScreenState =
  | { status: 'access-transition' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'empty' }
  | { status: 'loaded'; rows: readonly WatchlistRow[] }

export type WatchlistScreenProps = {
  state: WatchlistScreenState
  onBack: () => void
  /** Web's empty state "Go to Explorer". Falls back to `onBack` when not supplied. */
  onOpenExplorer?: () => void
  onRetry: () => void | Promise<void>
  refreshFailed?: boolean
  onRetryQuotes?: () => void | Promise<void>
  onSelectSymbol: (symbol: string) => void
  onRemove: (symbol: string) => void
  /** The symbol whose remove mutation is currently in flight, or null if none is. */
  removingSymbol: string | null
  /** The symbol whose last removal was refused; its row says so. */
  failedRemoval?: string | null
}

/** Web's `FinancialMarketsWatchlist`: the title, then one `TickerRow` per ticker, whose star removes it. */
export function WatchlistScreen({ state, onBack, onOpenExplorer, onRetry, refreshFailed, onRetryQuotes, onSelectSymbol, onRemove, removingSymbol, failedRemoval }: WatchlistScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()

  if (state.status === 'access-transition') return null

  if (state.status === 'loading') {
    return <MarketsLoading label={t('watchlist.loading')} palette={palette} backLabel={t('watchlist.back')} onBack={onBack} />
  }

  if (state.status === 'error' || state.status === 'invalid-response') {
    const key = state.status === 'invalid-response' ? 'invalidResponse' : 'error'
    return (
      <MarketsFailure
        title={t(`watchlist.${key}.title`)}
        message={t(`watchlist.${key}.message`)}
        backLabel={t('watchlist.back')}
        retryLabel={t('common.retry')}
        onBack={onBack}
        onRetry={onRetry}
        palette={palette}
      />
    )
  }

  return (
    <SafeAreaView edges={['left', 'right', 'bottom']} style={[marketsStyles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={marketsStyles.content}>
        <View style={marketsStyles.page}>
          <PageHeader title={t('navigation.watchlist')} />
          {refreshFailed ? (
            <Notice action={<Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" />} message={t('watchlist.refreshFailed')} />
          ) : null}

          {state.status === 'empty' ? (
            <View style={styles.emptyGroup}>
              <Text variant="bodyStrong">{t('watchlist.empty.title')}</Text>
              <Text style={styles.emptyMessage} tone="muted" variant="meta">{t('watchlist.empty.message')}</Text>
              <Button label={t('watchlist.empty.searchAction')} onPress={onOpenExplorer ?? onBack} variant="primary" />
            </View>
          ) : null}

          {state.status === 'loaded' ? (
            <View style={styles.list}>
              {state.rows.map((row, index) => (
                <Fragment key={row.symbol}>
                  <TickerRow
                    action={(
                      <Button
                        disabled={removingSymbol !== null}
                        icon="star-filled"
                        label={t('watchlist.remove', { symbol: row.symbol })}
                        loading={removingSymbol === row.symbol}
                        onPress={() => onRemove(row.symbol)}
                        size="icon"
                        variant="ghost"
                      />
                    )}
                    onPress={() => onSelectSymbol(row.symbol)}
                    row={row}
                    separated={index > 0}
                  />
                  {/* By the star that was pressed: the top of a long list is out of view. */}
                  {failedRemoval === row.symbol ? (
                    <View style={styles.refusal}><Notice scrollIntoView message={t('watchlist.removeFailed', { symbol: row.symbol })} tone="destructive" /></View>
                  ) : null}
                </Fragment>
              ))}
              {/* Each row says it has no data; this asks again for all of them. */}
              {onRetryQuotes ? <Button label={t('watchlist.retryQuotes')} onPress={onRetryQuotes} size="sm" style={styles.retry} variant="outline" /> : null}
            </View>
          ) : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  refusal: { paddingBottom: themeTokens.spacing[3] },
  // Flat rows with hairlines between them; no rule above the list.
  list: { width: '100%' },
  emptyGroup: { alignItems: 'flex-start', gap: themeTokens.spacing[3] },
  emptyMessage: { maxWidth: 384 },
  retry: { alignSelf: 'flex-start', marginTop: themeTokens.spacing[4] },
})
