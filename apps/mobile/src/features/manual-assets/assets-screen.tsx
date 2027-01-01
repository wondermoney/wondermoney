import { useTranslation } from 'react-i18next'
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Amount } from '@/components/ui/amount'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import type { IconName } from '@/components/ui/icon'
import { IconButton } from '@/components/ui/icon-button'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { PageHeader } from '@/components/ui/page-header'
import { ProgressBar } from '@/components/ui/progress-bar'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { Alert, Failure, Loading } from '@/features/loans/loans-screen'
import { useFormatMoney } from '@/lib/formatters/money-display'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import type { AssetKind, ManualAssetDto, ManualAssetsResponse } from './manual-assets-contract'
import { formatDay, shownValue, splitAssets, valueByKind } from './manual-assets-view-model'

export type AssetsViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: ManualAssetsResponse; refreshing?: boolean }
  | { status: 'refresh-error'; data: ManualAssetsResponse; refreshing?: boolean }

const KIND_GLYPHS: Record<AssetKind, IconName> = { property: 'home', vehicle: 'car', valuable: 'gem', other: 'layers', crypto_wallet: 'coins' }

export const kindGlyph = (kind: AssetKind): IconName => KIND_GLYPHS[kind]

/** "GBP and USD", or a plain list where the engine lacks Intl.ListFormat. */
export function currencyList(currencies: readonly string[], locale: string): string {
  try {
    if (typeof Intl.ListFormat === 'function') return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(currencies)
  } catch {
    // An unsupported locale falls through to the plain list.
  }
  return currencies.join(', ')
}

/**
 * Web's Assets page (`assets/assets-client.tsx`) at phone width: the total in the viewer's
 * currency (with what it leaves out for want of a rate), how many assets it counts and what each
 * kind is worth; the assets that count today, then the archived ones. Adding an asset is the
 * labelled title action; "Add crypto wallet" is the title row's glyph, only on a server that reads wallets
 * (`onCreateWallet` given). Adding from a file stays on the web, and the page says so.
 */
export function AssetsScreen({ state, onOpenAsset, onCreateAsset, onCreateWallet, onRefresh }: {
  state: AssetsViewState
  onOpenAsset: (assetId: number) => void
  /** Absent for someone who cannot add one: a household viewer, or the demo. */
  onCreateAsset?: () => void
  /** Absent for the same people, and when the server has no crypto wallet chain enabled. */
  onCreateWallet?: () => void
  onRefresh: () => void | Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <Loading label={t('manualAssets.loading')} />
  if (state.status === 'error' || state.status === 'invalid-response') {
    const key = state.status === 'invalid-response' ? 'invalid' : 'error'
    return <Failure title={t(`manualAssets.${key}Title`)} message={t(`manualAssets.${key}Message`)} onRetry={onRefresh} />
  }
  const { assets, summary } = state.data
  const { active, archived } = splitAssets(assets)
  const empty = assets.length === 0
  return (
    <View style={styles.safeArea}>
      <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
        <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
          <View style={styles.page}>
            {state.status === 'refresh-error' ? <Alert label={t('manualAssets.stale')} /> : null}
            {empty ? (
              <View style={styles.empty}>
                <Text accessibilityRole="header" variant="section">{t('manualAssets.emptyTitle')}</Text>
                <Text tone="muted" variant="meta">{t('manualAssets.emptyMessage')}</Text>
                {onCreateAsset ? <Button icon="plus" label={t('manualAssets.add')} onPress={onCreateAsset} style={styles.hug} /> : null}
                {onCreateWallet ? <Button icon="coins" label={t('cryptoWallet.add')} onPress={onCreateWallet} style={styles.hug} testID="assets-add-wallet" variant="outline" /> : null}
                {onCreateAsset ? <Text tone="muted" variant="meta">{t('manualAssets.importOnWeb')}</Text> : null}
              </View>
            ) : (
              <>
                <View style={styles.lead}>
                  <PageHeader
                    primaryAction={onCreateAsset ? <Button icon="plus" label={t('manualAssets.add')} onPress={onCreateAsset} testID="assets-add" /> : undefined}
                    action={onCreateWallet ? <IconButton accessibilityLabel={t('cryptoWallet.add')} icon="coins" onPress={onCreateWallet} testID="assets-add-wallet" /> : undefined}
                    title={t('manualAssets.title')}
                  />
                  <View style={styles.summary} testID="assets-summary">
                    <View style={styles.figure}>
                      <HeadlineFigure currency={summary.currencyCode} locale={locale} value={summary.totalValue} />
                      <Text tone="muted" variant="meta">{t('manualAssets.total')}</Text>
                      {/* A partial total never reads as a whole one. */}
                      {!summary.isComplete ? (
                        <Text accessibilityRole="alert" tone="muted" variant="meta">
                          {t('manualAssets.unconverted', { count: summary.unconvertedAssets, currencies: currencyList(summary.unconvertedCurrencies, locale) })}
                        </Text>
                      ) : null}
                    </View>
                    <LeadStats>
                      <LeadStat label={t('manualAssets.count')}><Text variant="amountLarge">{String(active.length)}</Text></LeadStat>
                    </LeadStats>
                    <AssetKinds assets={active} currency={summary.currencyCode} locale={locale} />
                  </View>
                </View>
                {active.length > 0 ? (
                  <List>
                    {active.map((asset, index) => <AssetRow key={asset.manualAssetKey} asset={asset} locale={locale} userCurrency={summary.currencyCode} separated={index > 0} onPress={() => onOpenAsset(asset.manualAssetKey)} />)}
                  </List>
                ) : null}
                {archived.length > 0 ? (
                  <Section title={t('manualAssets.archivedTitle')} aside={t('manualAssets.archivedDescription')} variant="open" testID="assets-archived">
                    <List>
                      {archived.map((asset, index) => <AssetRow key={asset.manualAssetKey} asset={asset} locale={locale} userCurrency={summary.currencyCode} separated={index > 0} onPress={() => onOpenAsset(asset.manualAssetKey)} />)}
                    </List>
                  </Section>
                ) : null}
                {onCreateAsset ? <Text tone="muted" variant="meta">{t('manualAssets.importOnWeb')}</Text> : null}
              </>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
      {/* The empty state's own "Add asset" is the one add there. */}
    </View>
  )
}

/** Web's `AssetKinds`: the total split by what the assets are, each kind on the same scale. */
function AssetKinds({ assets, currency, locale }: { assets: readonly ManualAssetDto[]; currency: string; locale: string }) {
  const { t } = useTranslation()
  const kinds = valueByKind(assets)
  if (kinds.length < 2) return null
  const most = kinds[0]!.value
  return (
    <View style={styles.kinds} testID="asset-kinds">
      {kinds.map(({ kind, value }) => (
        <View key={kind} style={styles.kind}>
          <KindHead currency={currency} locale={locale} name={t(`manualAssets.kinds.${kind}`)} value={value} />
          <ProgressBar track="border" value={most > 0 ? (value / most) * 100 : 0} />
        </View>
      ))}
    </View>
  )
}

function KindHead({ name, value, currency, locale }: { name: string; value: number; currency: string; locale: string }) {
  const line = useFigureRow(name, 'meta')
  return (
    <View style={[styles.kindHead, line.row]}>
      <Text style={line.name} variant="meta">{name}</Text>
      <View style={line.figure}><Amount currency={currency} locale={locale} size="amount" value={value} /></View>
    </View>
  )
}

/**
 * One asset: its kind and when it was last valued, its value in its own currency and, when that
 * is another currency, the API's converted value (or that there is no rate) beneath.
 */
function AssetRow({ asset, locale, userCurrency, separated, onPress }: { asset: ManualAssetDto; locale: string; userCurrency: string; separated: boolean; onPress: () => void }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const value = shownValue(asset)
  const foreign = asset.currency !== userCurrency
  // A wallet before its first sync has no value yet, so nothing to convert.
  const converted = foreign && !asset.archived && asset.value !== null
    ? (asset.valueInUserCurrency === null ? t('manualAssets.noRate') : formatMoney(asset.valueInUserCurrency, { locale, currency: userCurrency }))
    : null
  const lastValued = asset.lastValuation
    ? t('manualAssets.lastValued', { date: formatDay(asset.lastValuation.date, locale) })
    // A new wallet has no value until its first sync.
    : asset.kind === 'crypto_wallet' && !asset.archived ? t('cryptoWallet.notValuedYet') : null
  const label = [
    asset.name,
    t(`manualAssets.kinds.${asset.kind}`),
    asset.isPrivate ? t('manualAssets.private') : null,
    value === null ? null : `${formatMoney(value, { locale, currency: asset.currency })}, ${asset.currency}`,
    converted,
    lastValued,
  ].filter(Boolean).join(', ')
  return (
    <ListRow
      accessibilityLabel={label}
      badge={asset.isPrivate ? <Badge label={t('manualAssets.private')} tone="muted" /> : undefined}
      density="comfortable"
      figure={value === null ? undefined : <Amount currency={asset.currency} locale={locale} size="amountBase" value={value} />}
      figureMeta={converted ? <Text tone="muted" variant="meta">{converted}</Text> : undefined}
      leading={<EntityMark glyph={kindGlyph(asset.kind)} />}
      meta={[t(`manualAssets.kinds.${asset.kind}`), lastValued]}
      onPress={onPress}
      separated={separated}
      title={asset.name}
    />
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  lead: { gap: themeTokens.spacing[4] },
  summary: { gap: themeTokens.spacing[4] },
  figure: { gap: themeTokens.spacing[1] },
  kinds: { gap: themeTokens.spacing[4] },
  kind: { gap: themeTokens.spacing[2] },
  kindHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: themeTokens.spacing[3] },
  empty: { gap: themeTokens.spacing[3] },
  hug: { alignSelf: 'flex-start' },
})
