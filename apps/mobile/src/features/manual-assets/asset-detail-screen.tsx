import { valuationChanges } from '@wondermoney/shared/asset-valuation'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshControl, StyleSheet, View } from 'react-native'

import { Amount, MISSING } from '@/components/ui/amount'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { EntityMark } from '@/components/ui/entity-mark'
import { DateBlock } from '@/components/ui/date-block'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { OptionSheet } from '@/components/ui/sheet'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { Alert, Failure, Header, Loading } from '@/features/loans/loans-screen'
import { NetWorthChart } from '@/features/net-worth/net-worth-chart'
import { transactionDisplayDate } from '@/lib/dates/transaction-date'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { usePrivacyMode } from '@/lib/privacy/privacy-mode'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { archiveOrBringBack, confirmAction } from './asset-archive'
import { currencyList, kindGlyph } from './assets-screen'
import { CryptoWalletManage, CryptoWalletSection, type CryptoWalletActions } from './crypto-wallet-section'
import type { ManualAssetDto, ManualAssetResponse, ManualAssetValuationDto } from './manual-assets-contract'
import { changeSincePurchase, formatDay, isEstimated, shownValue } from './manual-assets-view-model'
import type { ManualAssetWriteFailure, ValuationWriteFailure } from './use-manual-asset-writes'

type Outcome = Promise<ManualAssetWriteFailure | null>

/** What the page can change about a hand-valued asset's past valuations. */
export type ValuationActions = Readonly<{
  /** A write is in flight: the rows' menus wait. */
  pending: boolean
  /** Opens Edit valuation. */
  onEdit: (valuationId: number) => void
  /** Remove, once confirmed; resolves with why it failed, or null. */
  onRemove: (valuationId: number) => Promise<ValuationWriteFailure | null>
}>

/** What a hand-valued asset's page can change on it; each write resolves with why it failed, or null. */
export type ManualAssetManageActions = Readonly<{
  /** A write is in flight: the controls wait. */
  pending: boolean
  /** Opens Edit asset. */
  onEdit: () => void
  /** Archive (once confirmed) or Bring back. */
  onSetArchived: (archived: boolean) => Outcome
  /** Delete, once confirmed; on success the route leaves the page. */
  onDelete: () => Outcome
}>

export type AssetDetailViewState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'invalid-response' }
  | { status: 'not-found' }
  | { status: 'invalid-id' }
  | { status: 'access-transition' }
  | { status: 'loaded'; data: ManualAssetResponse; refreshing?: boolean }
  | { status: 'refresh-error'; data: ManualAssetResponse; refreshing?: boolean }

/**
 * Web's asset page (`assets/[assetId]/asset-detail-client.tsx`) at phone width: "← Assets"; the
 * asset's mark, name and kind; today's value as the headline figure (and in the viewer's currency
 * when it is in another one); Update value as the one control; the value over time; the
 * valuations, newest first; then the details, with Archive (or Bring back) and Delete under them.
 * Edit sits beside Update value, as on the web, and a valuation is corrected or removed from its
 * row's "…". Someone who can only read, and the demo, are given none of these.
 *
 * A crypto wallet is valued by its daily sync, not by hand: it has no Update value and no list of
 * valuations, and shows its addresses and tokens (`CryptoWalletSection`) instead. Its own Edit
 * wallet, Archive (or Bring back) and Remove wallet sit under the details (`CryptoWalletManage`).
 */
export function AssetDetailScreen({ state, onBack, onUpdateValue, onRefresh, readOnly = false, wallet: walletActions, manage, valuationActions }: {
  state: AssetDetailViewState
  onBack: () => void
  /** Absent for someone who cannot change the asset. */
  onUpdateValue?: () => void
  /** The person may only look: the wallet offers nothing new, and a form of it that is open stays. */
  readOnly?: boolean
  onRefresh: () => void | Promise<void>
  /** A crypto wallet's writes; without them its section is read-only. */
  wallet?: CryptoWalletActions
  /** Edit, archive and delete for a hand-valued asset; without them the page offers none. */
  manage?: ManualAssetManageActions
  /** Correcting and removing past valuations; without them the list only reads. */
  valuationActions?: ValuationActions
}) {
  const { t, i18n } = useTranslation()
  const formatMoney = useFormatMoney()
  const palette = usePalette()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (state.status === 'access-transition') return null
  if (state.status === 'loading') return <Loading label={t('manualAssetDetail.loading')} />
  if (state.status !== 'loaded' && state.status !== 'refresh-error') {
    const key = state.status === 'invalid-response' ? 'invalid' : state.status === 'not-found' ? 'notFound' : state.status === 'invalid-id' ? 'invalidId' : 'error'
    return <Failure title={t(`manualAssetDetail.${key}Title`)} message={t(`manualAssetDetail.${key}Message`)} onRetry={state.status === 'invalid-id' || state.status === 'not-found' ? undefined : onRefresh} onBack={onBack} fallback="/assets" backLabel={t('manualAssetDetail.back')} />
  }
  const { asset, valuations, history, wallet } = state.data
  const isWallet = asset.kind === 'crypto_wallet'
  const money = (value: number) => formatMoney(value, { locale, currency: asset.currency })
  const value = shownValue(asset)
  const foreign = asset.currency !== asset.userCurrency
  const noRate = !asset.archived && foreign && asset.value !== null && asset.valueInUserCurrency === null
  const change = changeSincePurchase(asset)
  // The plus by hand: some phones' `Intl` ignores `signDisplay`.
  const percent = (ratio: number) => `${ratio > 0 ? '+' : ''}${formatNumber(ratio, locale, { style: 'percent', maximumFractionDigits: 1 })}`
  const points = [...history].sort((a, b) => a.date.localeCompare(b.date))
  const status = asset.archivedAt
    ? { label: t('manualAssetDetail.archivedOn', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(asset.archivedAt)) }) }
    : isEstimated(asset) && asset.lastValuation
      ? { label: t('manualAssetDetail.estimated', { date: formatDay(asset.lastValuation.date, locale) }) }
      : undefined
  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
      <FormScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={Boolean(state.refreshing)} onRefresh={() => void onRefresh()} tintColor={palette.primary} />}>
        <View style={styles.page}>
          <View style={styles.header}>
            <Header
              title={asset.name}
              descriptor={t(`manualAssets.kinds.${asset.kind}`)}
              badge={asset.isPrivate ? <Badge label={t('manualAssets.private')} tone="muted" /> : undefined}
              fallback="/assets"
              backLabel={t('manualAssetDetail.back')}
              onBack={onBack}
              leading={<EntityMark glyph={kindGlyph(asset.kind)} />}
              figure={(
                <View style={styles.figure}>
                <HeadlineFigure
                  currency={asset.currency}
                  label={asset.archived ? t('manualAssetDetail.lastValue') : t('manualAssetDetail.valueToday')}
                  labelBelow
                  locale={locale}
                  secondary={foreign && asset.valueInUserCurrency !== null ? { value: asset.valueInUserCurrency, currency: asset.userCurrency } : null}
                  status={status}
                  testID="asset-value"
                  value={value}
                />
                {change ? (
                  <LeadStats testID="asset-change">
                    <LeadStat label={t('manualAssetDetail.facts.changeSincePurchase')}>
                      <View style={styles.change}>
                        <Amount currency={asset.currency} delta locale={locale} size="amountLarge" value={change.amount} />
                        {change.ratio === null ? null : <Text tone={change.ratio < 0 ? 'destructive' : change.ratio > 0 ? 'success' : 'muted'} variant="amount">{percent(change.ratio)}</Text>}
                      </View>
                    </LeadStat>
                  </LeadStats>
                ) : null}
                {points.length > 1 ? (
                  <NetWorthChart
                    accessibilityLabel={t('manualAssetDetail.chartLabel', { from: formatDay(points[0].date, locale), to: formatDay(points[points.length - 1].date, locale) })}
                    currency={asset.currency}
                    locale={locale}
                    points={points}
                    timeAxis={{ curve: asset.growthRule || isWallet ? 'monotoneX' : 'stepAfter', formatLabel: (date) => formatDay(date, locale) }}
                  />
                ) : null}
                </View>
              )}
            />
            {noRate ? <Text accessibilityRole="alert" tone="muted" variant="meta">{t('manualAssets.unconverted', { count: 1, currencies: currencyList([asset.currency], locale) })}</Text> : null}
            {state.status === 'refresh-error' ? <Alert label={t('manualAssetDetail.stale')} /> : null}
            {isWallet && asset.value === null && !asset.archived ? <Text tone="muted" variant="meta">{t('cryptoWallet.detail.notValuedYet')}</Text> : null}
            {!isWallet && ((!asset.archived && onUpdateValue) || manage) ? (
              <View style={styles.actions}>
                {!asset.archived && onUpdateValue ? <Button icon="refresh-cw" label={t('manualAssetDetail.updateValue')} onPress={onUpdateValue} /> : null}
                {manage ? <Button disabled={manage.pending} icon="pencil" label={t('manualAssetDetail.manage.edit')} onPress={manage.onEdit} variant="outline" /> : null}
              </View>
            ) : null}
          </View>

          {isWallet && wallet ? (
            <CryptoWalletSection
              actions={walletActions ?? READ_ONLY_WALLET}
              readOnly={readOnly || asset.archived || walletActions === undefined}
              wallet={wallet}
            />
          ) : null}

          {asset.linkedLoans.length > 0 ? <AssetEquity asset={asset} locale={locale} /> : null}

          {!isWallet ? <Valuations actions={valuationActions} currency={asset.currency} locale={locale} valuations={valuations} /> : null}

          <Section title={t('manualAssetDetail.facts.title')} variant="open" testID="asset-facts">
            <View>
              <Fact first label={t('manualAssetDetail.facts.kind')} value={t(`manualAssets.kinds.${asset.kind}`)} />
              {asset.purchasePrice !== null || asset.purchaseDate !== null ? (
                <Fact
                  label={t('manualAssetDetail.facts.purchased')}
                  value={asset.purchasePrice !== null && asset.purchaseDate !== null
                    ? t('manualAssetDetail.facts.purchasedValue', { amount: money(asset.purchasePrice), date: formatDay(asset.purchaseDate, locale) })
                    : asset.purchasePrice !== null ? money(asset.purchasePrice) : formatDay(asset.purchaseDate!, locale)}
                />
              ) : null}
              {asset.growthRule ? (
                <Fact
                  label={t('manualAssetDetail.facts.growth')}
                  value={asset.growthRule.startDate
                    ? t('manualAssetDetail.facts.growthFrom', { rate: percent(asset.growthRule.annualRatePercent / 100), date: formatDay(asset.growthRule.startDate, locale) })
                    : percent(asset.growthRule.annualRatePercent / 100)}
                />
              ) : null}
              <Fact label={t('manualAssetDetail.facts.visibility')} value={asset.isPrivate ? t('manualAssetDetail.facts.private') : t('manualAssetDetail.facts.shared')} />
              {!asset.isOwner && asset.ownerFirstName ? <Fact label={t('manualAssetDetail.facts.owner')} value={asset.ownerFirstName} /> : null}
              {asset.notes ? <Fact label={t('manualAssetDetail.facts.notes')} value={asset.notes} /> : null}
            </View>
            {isWallet && walletActions ? <CryptoWalletManage actions={walletActions} asset={asset} readOnly={readOnly} /> : null}
            {!isWallet && manage ? <AssetManage actions={manage} archived={asset.archived} /> : null}
          </Section>
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/**
 * The valuations, newest first. With `actions`, each row's "…" corrects it or removes it, by web's
 * rules: an asset's only valuation has no Remove, and removing asks first. Under its value, a
 * valuation gives its difference from the one before (`valuationChanges`), as web does.
 */
function Valuations({ actions, currency, locale, valuations }: { actions?: ValuationActions; currency: string; locale: string; valuations: readonly ManualAssetValuationDto[] }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const [menuFor, setMenuFor] = useState<ManualAssetValuationDto | null>(null)
  const [failure, setFailure, turn] = useRefusal<ValuationWriteFailure>()
  const canRemove = valuations.length > 1
  const moneyLabel = useMoneyLabel()
  const { hidden } = usePrivacyMode()
  const changes = valuationChanges(valuations, currency)
  const changeLabel = (change: number | null) => change === null
    ? null
    : t('manualAssetDetail.valuationChange', { amount: `${change > 0 && !hidden ? '+' : ''}${moneyLabel(change, { locale, currency })}` })
  const remove = async (valuationId: number) => {
    if (!actions) return
    const confirmed = await confirmAction(t('manualAssetDetail.valuationActions.removeTitle'), t('manualAssetDetail.valuationActions.removeMessage'), t('common.cancel'), t('manualAssetDetail.valuationActions.remove'), true)
    if (!confirmed) return
    setFailure(null)
    setFailure(await actions.onRemove(valuationId))
  }
  const choose = (action: 'edit' | 'remove') => {
    if (!actions || !menuFor) return
    if (action === 'edit') actions.onEdit(menuFor.manualAssetValuationKey)
    else void remove(menuFor.manualAssetValuationKey)
  }
  return (
    <Section title={t('manualAssetDetail.valuationsTitle')} variant="open" testID="asset-valuations">
      <View>
        {valuations.map((valuation, index) => (
          <ListRow
            key={valuation.manualAssetValuationKey}
            accessibilityLabel={[formatDay(valuation.date, locale), formatMoney(valuation.value, { locale, currency }), changeLabel(changes[index]), valuation.note].filter(Boolean).join(', ')}
            figure={<Amount currency={currency} locale={locale} size="amountBase" value={valuation.value} />}
            figureMeta={changes[index] === null ? undefined : <Amount align="right" currency={currency} locale={locale} signed size="amountSmall" testID="asset-valuation-change" tone="muted" value={changes[index]} />}
            leading={<DateBlock date={transactionDisplayDate(`${valuation.date.slice(0, 10)}T00:00:00.000Z`)} withYear />}
            moreAccessibilityLabel={t('transactions.rowActions', { name: formatDay(valuation.date, locale) })}
            onMorePress={actions && !actions.pending ? () => setMenuFor(valuation) : undefined}
            separated={index > 0}
            testID="asset-valuation-row"
            title={valuation.note ?? t('manualAssetDetail.valuation')}
          />
        ))}
      </View>
      {failure ? <View style={styles.valuationFailure}><Notice key={turn} scrollIntoView message={t(`manualAssets.failures.${failure}`)} tone="destructive" testID="asset-valuation-failure" /></View> : null}
      <OptionSheet
        mode="menu"
        onClose={() => setMenuFor(null)}
        onSelect={choose}
        options={[
          { value: 'edit' as const, label: t('manualAssetDetail.valuationActions.edit') },
          ...(canRemove ? [{ value: 'remove' as const, label: t('manualAssetDetail.valuationActions.remove'), destructive: true }] : []),
        ]}
        title={menuFor ? formatDay(menuFor.date, locale) : ''}
        visible={menuFor !== null}
      />
    </Section>
  )
}

/**
 * Web's `AssetEquity`: what the asset is worth less what is still owed on the loans secured
 * against it, all in the asset's currency, then those loans in their own. A loan the API has no
 * rate for leaves no total and no equity (`—`), and the note says why rather than adding amounts
 * in different currencies. A negative equity keeps its minus sign and gets the "Underwater" note,
 * so it never rests on colour.
 */
function AssetEquity({ asset, locale }: { asset: ManualAssetDto; locale: string }) {
  const { t } = useTranslation()
  const formatMoney = useFormatMoney()
  const money = (value: number | null, currency = asset.currency) => value === null ? MISSING : formatMoney(value, { locale, currency })
  const unconverted = asset.unconvertedLoanCurrencies.length > 0
    ? asset.unconvertedLoanCurrencies
    : [...new Set(asset.linkedLoans.filter((loan) => loan.outstandingPrincipalInAssetCurrency === null).map((loan) => loan.currency))].sort()
  const note = asset.linkedDebt === null
    ? t('manualAssetDetail.equity.noRate', { currencies: currencyList(unconverted, locale), currency: asset.currency })
    : asset.value === null
      ? t('manualAssetDetail.equity.archived')
      : asset.equity !== null && asset.equity < 0 ? t('manualAssetDetail.equity.underwater') : null
  return (
    <Section title={t('manualAssetDetail.equity.title')} variant="open" testID="asset-equity">
      <View>
        <Fact first figure label={t('manualAssetDetail.equity.value')} value={money(asset.value)} />
        <Fact figure label={t('manualAssetDetail.equity.linkedDebt')} value={money(asset.linkedDebt)} />
        <Fact figure label={t('manualAssetDetail.equity.equity')} value={money(asset.equity)} />
      </View>
      {note ? <Text accessibilityRole={asset.linkedDebt === null ? 'alert' : undefined} style={styles.equityNote} tone="muted" variant="meta">{note}</Text> : null}
      <Text accessibilityRole="header" style={styles.loansHead} variant="action">{t('manualAssetDetail.equity.loans')}</Text>
      <View testID="asset-equity-loans">
        {asset.linkedLoans.map((loan, index) => (
          <Fact
            key={loan.loanKey}
            first={index === 0}
            figure
            label={loan.name}
            value={money(loan.outstandingPrincipal, loan.currency)}
            detail={loan.currency !== asset.currency && loan.outstandingPrincipalInAssetCurrency !== null
              ? t('manualAssetDetail.equity.converted', { amount: money(loan.outstandingPrincipalInAssetCurrency) })
              : undefined}
          />
        ))}
      </View>
    </Section>
  )
}

/**
 * Web's Archive / Bring back and Delete asset, under the details. Archiving asks first (it stops
 * counting in net worth from today; the history stays); bringing it back does not. Deleting asks
 * first, with web's warning, and cannot be undone.
 */
function AssetManage({ actions, archived }: { actions: ManualAssetManageActions; archived: boolean }) {
  const { t } = useTranslation()
  const [failure, setFailure, turn] = useRefusal<ManualAssetWriteFailure>()
  const [busy, setBusy] = useState<'archive' | 'delete' | null>(null)
  const run = async (which: 'archive' | 'delete', write: () => Outcome) => {
    setFailure(null)
    setBusy(which)
    try {
      setFailure(await write())
    } finally {
      setBusy(null)
    }
  }
  const archive = async () => {
    if (actions.pending) return
    await archiveOrBringBack(archived, t, (next) => run('archive', () => actions.onSetArchived(next)))
  }
  const remove = async () => {
    if (actions.pending) return
    const confirmed = await confirmAction(t('manualAssetDetail.manage.deleteTitle'), t('manualAssetDetail.manage.deleteMessage'), t('common.cancel'), t('manualAssetDetail.manage.delete'), true)
    if (confirmed) await run('delete', actions.onDelete)
  }
  return (
    <View style={styles.manage} testID="asset-manage">
      <View style={styles.actions}>
        <Button disabled={actions.pending} icon="archive" label={archived ? t('manualAssetDetail.manage.unarchive') : t('manualAssetDetail.manage.archive')} loading={busy === 'archive'} onPress={archive} variant="outline" />
        <Button disabled={actions.pending} icon="trash" label={t('manualAssetDetail.manage.delete')} loading={busy === 'delete'} onPress={remove} variant="destructive-quiet" />
      </View>
      {failure ? <Notice key={turn} scrollIntoView message={t(`manualAssets.failures.${failure}`)} tone="destructive" testID="asset-manage-failure" /> : null}
    </View>
  )
}

const noWrite = async () => null
const READ_ONLY_WALLET: CryptoWalletActions = {
  chains: [],
  pending: false,
  onToggleToken: noWrite,
  onAddAddress: noWrite,
  onSetLabel: noWrite,
  onRemoveAddress: noWrite,
  onSyncNow: noWrite,
  onUpdateWallet: noWrite,
  onSetArchived: noWrite,
  onDeleteWallet: noWrite,
}

function Fact({ label, value, detail, figure = false, first = false }: { label: string; value: string; detail?: string; figure?: boolean; first?: boolean }) {
  const palette = usePalette()
  return (
    <View accessible accessibilityLabel={[label, value, detail].filter(Boolean).join(', ')} style={[styles.fact, { borderBottomColor: palette.border }, first && styles.firstFact]}>
      <Text style={styles.factLabel} tone="muted" variant="meta">{label}</Text>
      <View style={styles.factValue}>
        <Text style={styles.factValueText} variant={figure ? 'amount' : 'meta'}>{value}</Text>
        {detail ? <Text style={styles.factValueText} tone="muted" variant="label">{detail}</Text> : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.layout.pageGap },
  header: { gap: themeTokens.spacing[4] },
  figure: { paddingTop: themeTokens.spacing[4], gap: themeTokens.spacing[6] },
  change: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: themeTokens.spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[3], borderBottomWidth: StyleSheet.hairlineWidth },
  firstFact: { paddingTop: 0 },
  factLabel: { flexShrink: 0 },
  factValue: { flexShrink: 1, alignItems: 'flex-end' },
  factValueText: { textAlign: 'right' },
  equityNote: { marginTop: themeTokens.spacing[3] },
  loansHead: { marginTop: themeTokens.spacing[6], marginBottom: themeTokens.spacing[1] },
  valuationFailure: { marginTop: themeTokens.spacing[3] },
  manage: { gap: themeTokens.spacing[3], marginTop: themeTokens.spacing[4] },
})
