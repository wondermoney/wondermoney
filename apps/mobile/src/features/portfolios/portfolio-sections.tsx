import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount, MISSING } from '@/components/ui/amount'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DataProvenance } from '@/components/ui/data-provenance'
import { assetMark, EntityMark, portfolioMark } from '@/components/ui/entity-mark'
import { useFigureRow } from '@/components/ui/figure-row'
import { HeadlineFigure } from '@/components/ui/headline-figure'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import type { AmountsCompleteness } from '@/lib/api/completeness'
import { useFormatMoney, useMoneyLabel } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { allocationSegments } from './allocation-segments'
import { translateAssetType } from './asset-type'
import { FeeConversionNotice } from './fee-conversion-notice'
import type { PortfolioAllocationDto, PortfolioMetricsDto } from './portfolios-contract'
import type { HoldingViewModel, PeriodReturnsViewModel, PortfolioRowViewModel } from './portfolios-view-model'
import type { PortfolioResourceState } from './use-portfolio-resource'

/**
 * The sections web's portfolio pages (`app/[locale]/(full-layout)/portfolio/page.tsx`,
 * `[portfolioId]/portfolio-client.tsx`) stack at phone width: each one an open section
 * (no rule, a 18/600 heading, space between sections), figures in Geist Mono, rows on the
 * canvas with hairlines between them. No cards around figures, no card inside a card.
 */

/** Percentage points → "20.6%" (unsigned). */
export function points(value: number, locale: string, digits = 1): string {
  try {
    return formatNumber(value / 100, locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })
  } catch {
    return `${value.toFixed(digits)}%`
  }
}

/** Percentage points → "+20.6%" / "-5.1%" / "0.0%" (web `signDisplay: "exceptZero"`). */
export function signedPoints(value: number, locale: string, digits = 1): string {
  // The sign is added by hand: Hermes ignores `signDisplay` without throwing, so it would drop the "+".
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  try {
    return sign + formatNumber(Math.abs(value) / 100, locale, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })
  } catch {
    return `${sign}${Math.abs(value).toFixed(digits)}%`
  }
}

const toneOf = (value: number | null): 'muted' | 'success' | 'destructive' => (value === null || value === 0 ? 'muted' : value > 0 ? 'success' : 'destructive')

// ─── Summary ────────────────────────────────────────────────────────────────

export type SummaryFigures = Readonly<{
  currency: string
  totalValue: number
  totalGainLoss: number
  totalGainLossPercent: number
  periodReturn: number | null
  /** Time- and money-weighted returns for the same period; absent from older APIs. */
  periodReturns?: PeriodReturnsViewModel
  assetCount: number
  /** When the values were last refreshed. */
  lastUpdated?: string
  unrealizedGains?: number
  realizedGains?: number
  feesLeftOut?: boolean
  /** A holding has no current price: the gains and returns are unknown, and say so. */
  missingPrice?: boolean
  /** The trades no exchange rate converts into `currency` that a gain reads; not whole, the total gain is unknown. */
  costCompleteness?: AmountsCompleteness
  /** The sales among them: not whole, the realized gain is unknown. */
  realizedCompleteness?: AmountsCompleteness
  /** The open positions among them: not whole, the unrealized gain is unknown. */
  unrealizedCompleteness?: AmountsCompleteness
}>

/**
 * Web's `PortfolioDashboardSummary`: what the investments are worth and what they have made since
 * they were bought, one portfolio's or, with `count`, every portfolio's together. The value over
 * the period (`chart`) closes it.
 */
export function PortfolioLead({ figures, count, locale, chart }: { figures: SummaryFigures; count?: number; locale: string; chart?: React.ReactNode }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const moneyLabel = useMoneyLabel()
  // A holding with no current price leaves today's value short, and a trade no rate converts
  // leaves the cost short: a gain measured from either would be made up, so it reads as unknown.
  const missingRate = figures.costCompleteness?.isComplete === false
  const gainsUnknown = figures.missingPrice === true || missingRate
  // Each part names its own gaps: a sale that read an unconverted trade hides only the realized
  // gain, an open position's only the unrealized one.
  const realizedUnknown = figures.realizedCompleteness ? figures.realizedCompleteness.isComplete === false : missingRate
  const unrealizedUnknown = figures.missingPrice === true || (figures.unrealizedCompleteness ? figures.unrealizedCompleteness.isComplete === false : missingRate)
  const missingDays = figures.periodReturns?.missingSnapshotDays ?? 0
  return (
    <View style={styles.summary} testID="portfolio-summary">
      <View style={styles.leadFigure}>
        <HeadlineFigure
          accessibilityLabel={`${t('portfolioSections.totalValue')}, ${moneyLabel(figures.totalValue, { locale, currency: figures.currency })}`}
          currency={figures.currency}
          locale={locale}
          value={figures.totalValue}
        />
        {count !== undefined ? <Text tone="muted" variant="meta">{t('portfolioSections.inPortfolios', { count })}</Text> : null}
        <DataProvenance label={(time) => t('portfolioSections.valuationsUpdated', { time })} updatedAt={figures.lastUpdated} variant="meta" />
        <View style={styles.inlineValue} testID="portfolio-total-gain">
          {gainsUnknown ? <Text tone="muted" variant="meta">{t('portfolioSections.gainUnknown')}</Text> : (
            <>
              <Amount currency={figures.currency} delta locale={locale} size="amountBase" value={figures.totalGainLoss} />
              <Text tone={toneOf(figures.totalGainLossPercent)} variant="amountBase">{signedPoints(figures.totalGainLossPercent, locale)}</Text>
              <Text tone="muted" variant="meta">{t('portfolioSections.sinceInvested')}</Text>
            </>
          )}
        </View>
        {figures.feesLeftOut ? <FeeConversionNotice scope="gains" palette={palette} /> : null}
        <UnconvertedAmountsNote completeness={figures.costCompleteness} testID="portfolio-cost-unconverted" />
        {missingDays > 0 ? <Text testID="portfolio-missing-snapshots" tone="muted" variant="label">{t('portfolioSections.missingSnapshots', { count: missingDays })}</Text> : null}
      </View>
      {figures.unrealizedGains !== undefined || figures.realizedGains !== undefined ? (
        <LeadStats>
          {figures.unrealizedGains !== undefined ? (
            <LeadStat label={t('portfolioSections.unrealizedGains')} testID="portfolio-unrealized-gains">
              <Gain currency={figures.currency} locale={locale} reason={figures.missingPrice ? t('portfolioSections.noCurrentPrice') : undefined} unknown={unrealizedUnknown} value={figures.unrealizedGains} />
            </LeadStat>
          ) : null}
          {figures.realizedGains !== undefined ? (
            <LeadStat label={t('portfolioSections.realizedGains')} testID="portfolio-realized-gains">
              <Gain currency={figures.currency} locale={locale} unknown={realizedUnknown} value={figures.realizedGains} />
            </LeadStat>
          ) : null}
        </LeadStats>
      ) : null}
      {chart}
    </View>
  )
}

/** A gain in its own part of the lead: its amount, or a dash and why there is none. */
function Gain({ value, currency, locale, unknown, reason }: { value: number; currency: string; locale: string; unknown: boolean; reason?: string }) {
  if (!unknown) return <SignedMoney currency={currency} locale={locale} signed size="amountLarge" value={value} />
  return reason ? <Text tone="muted" variant="meta">{reason}</Text> : <Text tone="muted" variant="amountLarge">{MISSING}</Text>
}

/** A money figure at stat size; `signed` adds web's `signDisplay: "always"` plus sign. */
export function SignedMoney({ value, currency, locale, signed = false, size = 'stat' }: { value: number | null; currency: string; locale: string; signed?: boolean; size?: 'stat' | 'amountLarge' | 'amountBase' | 'amount' | 'amountSmall' }) {
  if (signed && value !== null && value > 0) {
    return (
      <View style={styles.signed}>
        <Text variant={size}>+</Text>
        <Amount currency={currency} locale={locale} size={size} value={value} />
      </View>
    )
  }
  return <Amount currency={currency} locale={locale} size={size} value={value} />
}

// ─── Section states ─────────────────────────────────────────────────────────

export function SectionStatus({ state, onRetry, children }: { state: PortfolioResourceState<unknown>; /** Reads the section again after it failed. */ onRetry?: () => void; children: () => React.ReactNode }) {
  const { t } = useTranslation()
  const palette = usePalette()
  if (state.status === 'loading') {
    return <View accessible accessibilityRole="progressbar" accessibilityLabel={t('portfolioSections.loading')} style={styles.placeholder}><View style={[styles.skeleton, { backgroundColor: palette.muted }]} /></View>
  }
  if (state.status === 'error') {
    return (
      <View style={styles.failed}>
        <Text accessibilityRole="alert" tone="muted" variant="meta">{t('portfolioSections.sectionError')}</Text>
        {onRetry ? <Button label={t('common.retry')} onPress={onRetry} size="sm" variant="outline" /> : null}
      </View>
    )
  }
  return <>{children()}</>
}

// ─── Return and risk ────────────────────────────────────────────────────────

/** One figure: what it says in plain words, its definition under it, and the value. */
function ReturnRow({ label, hint, testID, children }: { label: string; hint?: string; testID?: string; children: React.ReactNode }) {
  const line = useFigureRow(`${label} ${hint ?? ''}`, 'body')
  return (
    <View accessible style={[styles.returnRow, line.row]} testID={testID}>
      <View style={[styles.returnLabel, line.row && line.name]}>
        <Text variant="body">{label}</Text>
        {hint ? <Text tone="muted" variant="label">{hint}</Text> : null}
      </View>
      <View style={[styles.returnValue, line.row && line.figure]}>{children}</View>
    </View>
  )
}

/**
 * Web's `PortfolioReturns`: how the investments did over the period and, with `metrics` (which the
 * API works out for the portfolios together), how bumpy the way was, one line per figure. A figure
 * the API withholds says why, never a zero.
 */
export function PortfolioReturnsSection({ figures, metrics, periodLabel, locale }: { figures: SummaryFigures; metrics?: PortfolioResourceState<PortfolioMetricsDto>; periodLabel: string; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  const returns = figures.periodReturns
  const missing = (reason: string) => <Text align="right" tone="muted" variant="meta">{reason}</Text>
  const unavailable = figures.missingPrice ? t('portfolioSections.noCurrentPrice') : figures.assetCount > 0 ? t('portfolioSections.needsHistory') : t('portfolioSections.noHoldings')
  const returnValue = (value: number | null) => (value === null ? missing(unavailable) : <Text tone={toneOf(value)} variant="amountBase">{signedPoints(value, locale, 2)}</Text>)
  const figure = (text: string) => <Text variant="amountBase">{text}</Text>
  const risk = metrics?.status === 'loaded' ? metrics.data.metrics : null
  return (
    <Section aside={periodLabel} title={t(metrics ? 'portfolioSections.returnsAndRisk' : 'portfolioSections.returns')} variant="open" testID="portfolio-returns">
      <List divided>
        {returns ? (
          <ReturnRow hint={t('portfolioSections.moneyWeightedHelp')} label={t(returns.moneyWeightedAnnualized ? 'portfolioSections.moneyReturnedYearly' : 'portfolioSections.moneyReturned')} testID="portfolio-money-weighted">
            {returnValue(returns.moneyWeighted)}
          </ReturnRow>
        ) : null}
        {/* An API older than the two period returns has only the simple one. */}
        <ReturnRow hint={returns ? t('portfolioSections.timeWeightedHelp') : undefined} label={t('portfolioSections.investmentsReturned')} testID="portfolio-time-weighted">
          {returnValue(returns ? returns.timeWeighted : figures.periodReturn)}
        </ReturnRow>
        {risk && risk.annualYield !== null ? <ReturnRow label={t('portfolioSections.annualYield')}>{returnValue(risk.annualYield)}</ReturnRow> : null}
        {risk ? (
          <ReturnRow label={t('portfolioSections.largestFall')}>
            {risk.maxDrawdown === null ? missing(t('portfolioSections.unavailable.maxDrawdown')) : figure(signedPoints(-Math.abs(risk.maxDrawdown), locale))}
          </ReturnRow>
        ) : null}
        {risk ? (
          <ReturnRow label={t('portfolioSections.volatility')}>
            {risk.volatility === null ? missing(t('portfolioSections.unavailable.volatility')) : figure(points(risk.volatility, locale))}
          </ReturnRow>
        ) : null}
        {risk && risk.sharpeRatio !== null ? (
          <ReturnRow hint={t('portfolioSections.sharpeBasis')} label={t('portfolioSections.sharpeRatio')}>
            {figure(formatNumber(risk.sharpeRatio, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}
          </ReturnRow>
        ) : null}
        {risk ? (
          <ReturnRow hint={t('portfolioSections.riskLevelHelp')} label={t('portfolioSections.riskLevel')}>
            {risk.riskLevel === null ? missing(t('portfolioSections.unavailable.riskLevel')) : <Text variant="bodyStrong">{t(`portfolioSections.riskLevels.${risk.riskLevel}`)}</Text>}
          </ReturnRow>
        ) : null}
      </List>
      {metrics?.status === 'loading' ? <View accessibilityLabel={t('portfolioSections.loading')} accessibilityRole="progressbar" accessible style={[styles.skeleton, { backgroundColor: palette.muted }]} /> : null}
      {metrics?.status === 'error' ? <Text accessibilityRole="alert" tone="muted" variant="meta">{t('portfolioSections.sectionError')}</Text> : null}
      {risk && (risk.annualYield === null || risk.sharpeRatio === null) ? <Text tone="muted" variant="label">{t('portfolioSections.needsAYear')}</Text> : null}
    </Section>
  )
}

// ─── Positions ──────────────────────────────────────────────────────────────

type AllocationView = 'asset' | 'sector' | 'type'

/**
 * Web's `PortfolioPositions`: how what is held is split, drawn as one bar, over the positions
 * with what each has made and is worth. By asset, each row carries its colour in the bar; by
 * sector or type, the bar names its own parts.
 */
export function PortfolioPositionsSection({ allocation, holdings, locale, onOpen }: {
  allocation?: PortfolioResourceState<PortfolioAllocationDto>
  holdings: PortfolioResourceState<readonly HoldingViewModel[]>
  locale: string
  /** Opens a holding; without it the rows are only read. */
  onOpen?: (holding: HoldingViewModel) => void
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [view, setView] = useState<AllocationView>('asset')
  const data = allocation?.status === 'loaded' ? allocation.data : null
  const items = (view === 'asset' ? data?.byAsset : view === 'sector' ? data?.bySector : data?.byType) ?? []
  const segments = allocationSegments(items, palette)
  const colors = view === 'asset' ? new Map(segments.flatMap((segment) => segment.names.map((name) => [name, segment.color] as const))) : undefined
  const nameOf = (names: readonly string[]) => (names.length > 1 || (view === 'sector' && names[0] === 'Other') ? t('portfolioSections.other') : view === 'type' ? translateAssetType(names[0]!, t) : names[0]!.replace('CURRENCY_', ''))
  const options: { value: AllocationView; label: string }[] = [
    { value: 'asset', label: t('portfolioSections.byAsset') },
    ...(data?.bySector?.length ? [{ value: 'sector' as const, label: t('portfolioSections.bySector') }] : []),
    ...(data?.byType.length ? [{ value: 'type' as const, label: t('portfolioSections.byType') }] : []),
  ]
  return (
    <Section title={t('portfolioSections.holdings')} variant="open" testID="portfolio-holdings">
      {data?.byAsset?.length && options.length > 1 ? <SegmentedControl accessibilityLabel={t('portfolioSections.allocationView')} fill onChange={setView} options={options} value={view} /> : null}
      {segments.length > 0 ? (
        <View style={styles.stack}>
          <View
            accessibilityLabel={segments.map((segment) => t('portfolioSections.allocationShare', { label: nameOf(segment.names), percent: points(segment.percentage, locale) })).join('; ')}
            accessibilityRole="image"
            accessible
            style={styles.allocationBar}
            testID="portfolio-allocation"
          >
            {segments.map((segment) => <View key={segment.names.join()} style={{ flexBasis: 0, flexGrow: segment.percentage, minWidth: 2, backgroundColor: segment.color }} />)}
          </View>
          {view === 'asset' ? null : (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.legend} testID="portfolio-allocation-legend">
              {segments.map((segment) => (
                <View key={segment.names.join()} style={styles.legendItem}>
                  <View style={[styles.swatch, { backgroundColor: segment.color }]} />
                  <Text style={styles.shrink} variant="meta">{nameOf(segment.names)}</Text>
                  <Text tone="muted" variant="amount">{points(segment.percentage, locale)}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null}
      <SectionStatus state={holdings}>
        {() => {
          // Largest first, in step with the bar above.
          const rows = [...(holdings as { data: readonly HoldingViewModel[] }).data].sort((a, b) => (b.currentValue ?? -1) - (a.currentValue ?? -1))
          return rows.length === 0
            ? <Text tone="muted" variant="meta">{t('portfolioSections.noHoldings')}</Text>
            : (
              <List divided>
                {rows.map((holding) => <HoldingRow color={colors?.get(holding.symbol)} holding={holding} key={`${holding.portfolioId ?? ''}-${holding.id}`} locale={locale} onPress={onOpen ? () => onOpen(holding) : undefined} />)}
              </List>
            )
        }}
      </SectionStatus>
    </Section>
  )
}

// ─── Portfolio breakdown ────────────────────────────────────────────────────

/**
 * Web's `PortfolioBreakdown`: each portfolio, its share of the total, what it is worth and what it
 * has made. Rows open the portfolio. One excluded from the aggregate dashboard says so in place of
 * its share.
 */
export function PortfolioBreakdownSection({ portfolios, locale, onSelect }: { portfolios: readonly PortfolioRowViewModel[]; locale: string; onSelect: (id: number) => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  return (
    <Section title={t('portfolioSections.portfolios')} variant="open">
      <List divided>
        {portfolios.map((portfolio) => {
          const value = formatMoney(portfolio.value, { locale, currency: portfolio.currency })
          // Null when a holding has no current price or its cost misses a rate: unknown, not a loss.
          const gain = portfolio.gainPercent === null ? MISSING : signedPoints(portfolio.gainPercent, locale)
          return (
            <ListRow
              key={portfolio.id}
              testID="portfolio-row"
              accessibilityLabel={[portfolio.name, value, portfolio.excluded ? t('portfolioSections.excludedFromTotals') : portfolio.weight !== undefined ? t('portfolioSections.shareOfTotal', { share: points(portfolio.weight, locale) }) : null, `${t('portfolioSections.gain')} ${gain}`].filter(Boolean).join(', ')}
              leading={<EntityMark {...portfolioMark({ name: portfolio.brokerName })} />}
              onPress={() => onSelect(portfolio.id)}
              title={portfolio.name}
              meta={[portfolio.excluded ? t('portfolioSections.excludedFromTotals') : portfolio.weight !== undefined ? t('portfolioSections.shareOfTotal', { share: points(portfolio.weight, locale) }) : null]}
              density="comfortable"
              figure={<Amount align="right" currency={portfolio.currency} locale={locale} size="amountBase" value={portfolio.value} />}
              figureMeta={<Text align="right" tone={toneOf(portfolio.gainPercent)} variant="amount">{gain}</Text>}
            />
          )
        })}
      </List>
    </Section>
  )
}

// ─── Dividend income ────────────────────────────────────────────────────────

export type DividendIncomeData = Readonly<{ currency: string | null; dividends: readonly Readonly<{ symbol: string; value: number }>[]; totalDividends: number; completeness?: AmountsCompleteness }>

/** Whether there is anything to say about dividends: some were received, or some were left out of the total. */
export const hasDividendIncome = (data: DividendIncomeData) => data.totalDividends > 0 || data.completeness?.isComplete === false

/**
 * Web's `PortfolioDividendIncome`: the dividends received, by asset and largest first, with their
 * total in the section's head. Nothing until there is one, or one was left out for want of a rate.
 */
export function DividendIncomeSection({ data, holdings = [], locale }: { data: DividendIncomeData; /** Names and logos for the assets still held. */ holdings?: readonly HoldingViewModel[]; locale: string }) {
  const formatMoney = useFormatMoney()
  const moneyLabel = useMoneyLabel()
  const { t } = useTranslation()
  if (!hasDividendIncome(data)) return null
  const { currency } = data
  // Without a currency the figure says so: it is never put in one it may not be in.
  const unnamed = (value: number) => t('portfolioAnalytics.valueCurrencyUnavailable', { value: formatMoney(value, { locale, currency: null, minimumFractionDigits: 0, maximumFractionDigits: 2 }) })
  const label = (value: number) => (currency ? moneyLabel(value, { locale, currency }) : unnamed(value))
  const rows = data.dividends.filter((item) => item.value !== 0).sort((a, b) => b.value - a.value)
  return (
    <Section
      action={data.totalDividends > 0 ? (
        <View accessibilityLabel={`${t('portfolioDetail.dividendIncome.total')}, ${label(data.totalDividends)}`} accessible>
          {currency ? <Amount currency={currency} locale={locale} size="amountBase" value={data.totalDividends} /> : <Text variant="meta">{unnamed(data.totalDividends)}</Text>}
        </View>
      ) : undefined}
      testID="portfolio-dividends"
      title={t('portfolioSections.dividends')}
      variant="open"
    >
      <List divided>
        {rows.map((item) => {
          const holding = holdings.find((candidate) => candidate.symbol === item.symbol)
          return (
            <ListRow
              accessibilityLabel={`${item.symbol}, ${label(item.value)}`}
              density="comfortable"
              figure={currency ? <Amount currency={currency} delta locale={locale} size="amountBase" value={item.value} /> : <Text variant="meta">{unnamed(item.value)}</Text>}
              key={item.symbol}
              leading={<EntityMark {...assetMark(item.symbol, holding?.logoUrl)} />}
              meta={[holding?.name]}
              title={item.symbol}
            />
          )
        })}
      </List>
      <UnconvertedAmountsNote completeness={data.completeness} testID="dividend-income-unconverted" />
    </Section>
  )
}

// ─── Holdings ───────────────────────────────────────────────────────────────

/**
 * One position: its colour in the bar, its mark, symbol and name, then what it is worth with what
 * it has made under it. Price, average cost and quantity live on the holding screen it opens.
 */
function HoldingRow({ holding, color, locale, onPress }: { holding: HoldingViewModel; color?: string; locale: string; onPress?: () => void }) {
  const formatMoney = useFormatMoney()
  const { t } = useTranslation()
  const unavailable = t('portfolioDetail.unavailable')
  const money = (value: number | null) => (value === null ? unavailable : formatMoney(value, { locale, currency: holding.currency }))
  const signedMoney = (value: number) => `${value > 0 ? '+' : ''}${formatMoney(value, { locale, currency: holding.currency })}`
  const percent = (value: number | null) => (value === null ? null : signedPoints(value, locale))
  const gain = holding.gain === null ? null : [signedMoney(holding.gain), percent(holding.gainPercent)].filter(Boolean).join('  ')
  const accessibilityLabel = [holding.symbol, holding.name, holding.isInvalid ? t('portfolioDetail.needsAttention') : null, holding.isInvalid ? t('portfolioDetail.invalidHolding') : null, holding.feeConversionIncomplete ? t('portfolioFees.holding') : null, `${t('portfolioDetail.currentValue')} ${money(holding.currentValue)}`, `${t('portfolioDetail.gainLoss')} ${gain ?? unavailable}`].filter(Boolean).join(', ')
  return (
    <ListRow
      testID={holding.isInvalid ? 'invalid-holding' : 'holding-row'}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      density="comfortable"
      leading={(
        <View style={styles.legendItem}>
          {color ? <View style={[styles.swatch, { backgroundColor: color }]} testID="holding-color" /> : null}
          <EntityMark {...assetMark(holding.symbol, holding.logoUrl)} testID="holding-mark" />
        </View>
      )}
      title={holding.symbol}
      badge={holding.isInvalid ? <Badge label={t('portfolioDetail.needsAttention')} tone="destructive" /> : holding.feeConversionIncomplete ? <Badge label={t('portfolioFees.holdingLabel')} tone="warning" /> : undefined}
      meta={[holding.name, holding.isInvalid ? t('portfolioDetail.invalidHolding') : null]}
      figure={<Amount align="right" currency={holding.currency} locale={locale} size="amountBase" value={holding.currentValue} />}
      figureMeta={<Text align="right" tone={toneOf(holding.gain)} variant="amountSmall">{gain ?? MISSING}</Text>}
    />
  )
}

const { radius, spacing } = themeTokens

const styles = StyleSheet.create({
  shrink: { flexShrink: 1 },
  summary: { gap: spacing[6] },
  leadFigure: { gap: spacing[2] },
  inlineValue: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing[2] },
  signed: { flexDirection: 'row', alignItems: 'baseline' },
  placeholder: { paddingVertical: spacing[2] },
  failed: { alignItems: 'flex-start', gap: spacing[2] },
  skeleton: { height: 96, borderRadius: radius.md },
  stack: { gap: spacing[3] },
  allocationBar: { height: 16, flexDirection: 'row', overflow: 'hidden', borderRadius: radius.sm, gap: 2 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[6], rowGap: spacing[2] },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  returnRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing[4], paddingVertical: spacing[3] },
  returnLabel: { flex: 1, gap: 2 },
  returnValue: { maxWidth: '45%', alignItems: 'flex-end' },
})
