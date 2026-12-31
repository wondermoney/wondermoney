import { csvFileText } from '@wondermoney/shared/csv-escape'
import { realizedGainsCsvColumns, type RealizedGainsCsvLabels, realizedGainsCsvName, realizedGainsCsvRows } from '@wondermoney/shared/realized-gains-csv'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Amount, MISSING } from '@/components/ui/amount'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DateBlock } from '@/components/ui/date-block'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { LeadStat, LeadStats } from '@/components/ui/lead-stats'
import { List, ListRow } from '@/components/ui/list-row'
import { Section } from '@/components/ui/section'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Text } from '@/components/ui/text'
import { UnconvertedAmountsNote } from '@/components/ui/unconverted-amounts-note'
import { ReportExportButton, ReportSectionTitle } from '@/features/reports/report-screen-parts'
import { useCsvExport } from '@/features/reports/use-csv-export'
import { formatTransactionDate, transactionDisplayDate } from '@/lib/dates/transaction-date'
import { useFormatQuantity, useMoneyLabel } from '@/lib/formatters/money-display'
import { formatNumber } from '@/lib/formatters/number-format'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { FeeConversionNotice } from './fee-conversion-notice'
import { SectionStatus } from './portfolio-sections'
import type { ClosedPositionDto, RealizedDisposalDto, RealizedGainsDto } from './portfolios-contract'
import type { PortfolioResourceState } from './use-portfolio-resource'
import type { RealizedGainsModel } from './use-realized-gains'

/** Sales are read a page at a time in place: the section is one of several on its page. */
const SALES_PAGE = 20
const DAY: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
const ALL_YEARS = 'all'

/** A labelled figure on a row's own line under its name. */
function RowFigure({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={styles.rowFigure}><Text tone="muted" variant="label">{label}</Text>{children}</View>
}

/** The chosen year's sales as a file, the same one web downloads. */
function ExportSales({ sales, year }: { sales: readonly RealizedDisposalDto[]; year: number | null }) {
  const { t } = useTranslation()
  const createFile = useCallback(() => {
    const labels: RealizedGainsCsvLabels = {
      asset: t('portfolioSections.realized.columns.asset'),
      costBasis: t('portfolioSections.realized.costBasis'),
      currency: t('portfolioSections.realized.columns.currency'),
      date: t('portfolioSections.realized.columns.date'),
      heldSince: t('portfolioSections.realized.heldSince'),
      name: t('portfolioSections.realized.columns.name'),
      portfolio: t('portfolioSections.realized.columns.portfolio'),
      proceeds: t('portfolioSections.realized.proceeds'),
      quantity: t('portfolioSections.realized.columns.quantity'),
      realizedGain: t('portfolioSections.realized.gain'),
    }
    return { csv: csvFileText(realizedGainsCsvRows(sales, labels), realizedGainsCsvColumns(labels)), filename: `${realizedGainsCsvName(year)}.csv` }
  }, [sales, t, year])
  const { state, exportCsv } = useCsvExport(createFile)
  return <ReportExportButton errorMessage={t('portfolioSections.realized.exportError')} onExport={exportCsv} status={state.status} />
}

/**
 * Web's `PortfolioRealizedGains`: what each sale made or lost, by year. The API gives every figure:
 * proceeds after the sale's fee, and the cost the portfolio's method counts, so the sales add up to
 * "From sales" in the lead. Nothing until there is a sale.
 */
export function RealizedGainsSection({ gains, showPortfolio, locale }: { gains: RealizedGainsModel; /** Names each sale's portfolio, where several are mixed. */ showPortfolio: boolean; locale: string }) {
  const { t } = useTranslation()
  const palette = usePalette()
  // What is open belongs to the year it was opened for.
  const [open, setOpen] = useState<{ year: number | null; count: number }>({ year: null, count: SALES_PAGE })
  const { lifetime, selected, outdated, year, years } = gains
  if (lifetime.status === 'loading') return null
  if (lifetime.status === 'loaded' && years.length + lifetime.data.disposals.length === 0) return null
  const shown = open.year === year ? open.count : SALES_PAGE
  // Not a file of sales that may have changed: web takes its button away too when a read fails.
  const sales = lifetime.status === 'loaded' && selected.status === 'loaded' && !outdated ? selected.data.disposals : []
  return (
    <Section variant="open" testID="portfolio-realized">
      <ReportSectionTitle
        action={sales.length > 0 ? <ExportSales key={year ?? ALL_YEARS} sales={sales} year={year} /> : undefined}
        title={t('portfolioSections.realized.title')}
      />
      <Text tone="muted" variant="meta">{t('portfolioSections.realized.description')}</Text>
      {years.length > 0 ? (
        <SegmentedControl
          accessibilityLabel={t('portfolioSections.realized.year')}
          onChange={(value) => gains.onSelectYear(value === ALL_YEARS ? null : Number(value))}
          options={[{ value: ALL_YEARS, label: t('portfolioSections.realized.allYears') }, ...years.map((value) => ({ value: String(value), label: String(value) }))]}
          scrollable
          testID="portfolio-realized-years"
          value={year === null ? ALL_YEARS : String(year)}
        />
      ) : null}
      <SectionStatus onRetry={gains.onRetry} state={lifetime.status === 'error' ? lifetime : selected}>
        {() => {
          const { data } = selected as { data: RealizedGainsDto }
          const rest = data.disposals.length - shown
          return (
            <>
              <LeadStats testID="portfolio-realized-totals">
                <LeadStat label={t('portfolioSections.realized.gain')} testID="portfolio-realized-gain"><Amount currency={data.currencyCode} delta locale={locale} size="amountLarge" value={data.totals.realizedGain} /></LeadStat>
                <LeadStat currency={data.currencyCode} label={t('portfolioSections.realized.proceeds')} locale={locale} testID="portfolio-realized-proceeds" value={data.totals.proceeds} />
                <LeadStat currency={data.currencyCode} label={t('portfolioSections.realized.costBasis')} locale={locale} testID="portfolio-realized-cost" value={data.totals.costBasis} />
                <LeadStat label={t('portfolioSections.realized.sales')} testID="portfolio-realized-sales" text={formatNumber(data.totals.sales, locale)} />
              </LeadStats>
              {data.disposals.length === 0 ? <Text tone="muted" variant="meta">{t('portfolioSections.realized.emptyYear')}</Text> : (
                <List divided>
                  {data.disposals.slice(0, shown).map((sale) => <SaleRow currency={sale.currencyCode ?? data.currencyCode} key={sale.transactionKey} locale={locale} sale={sale} showPortfolio={showPortfolio} />)}
                </List>
              )}
              {rest > 0 ? <Button label={t('transactions.showMore', { count: Math.min(rest, SALES_PAGE) })} onPress={() => setOpen({ year, count: shown + SALES_PAGE })} style={styles.hug} testID="portfolio-realized-more" variant="secondary" /> : null}
              {data.disposals.some((sale) => sale.feeConversionIncomplete) ? <FeeConversionNotice palette={palette} scope="gains" /> : null}
              <UnconvertedAmountsNote completeness={data.completeness} testID="portfolio-realized-unconverted" />
            </>
          )
        }}
      </SectionStatus>
    </Section>
  )
}

/** One sale: its date, the asset and what it made, with what went into that under it. */
function SaleRow({ sale, currency, locale, showPortfolio }: { sale: RealizedDisposalDto; currency: string; locale: string; showPortfolio: boolean }) {
  const { t } = useTranslation()
  const formatQuantity = useFormatQuantity()
  const moneyLabel = useMoneyLabel()
  const day = (value: string) => formatTransactionDate(value, locale, DAY)
  const money = (value: number | null) => (value === null ? t('common.unavailable') : moneyLabel(value, { locale, currency }))
  const quantity = t('portfolioActivity.quantityValue', { value: formatQuantity(sale.quantity, { locale, maximumFractionDigits: 6 }) })
  const heldSince = sale.holdingPeriodStart === null ? MISSING : day(sale.holdingPeriodStart)
  return (
    <ListRow
      accessibilityLabel={[
        sale.symbol,
        sale.financialAssetName,
        day(sale.date),
        showPortfolio ? sale.portfolioName : null,
        sale.feeConversionIncomplete ? t('portfolioFees.holdingLabel') : null,
        quantity,
        `${t('portfolioSections.realized.gain')} ${money(sale.realizedGain)}`,
        `${t('portfolioSections.realized.proceeds')} ${money(sale.proceeds)}`,
        `${t('portfolioSections.realized.costBasis')} ${money(sale.costBasis)}`,
        sale.holdingPeriodStart === null ? null : `${t('portfolioSections.realized.heldSince')} ${heldSince}`,
      ].filter(Boolean).join(', ')}
      badge={sale.feeConversionIncomplete ? <Badge label={t('portfolioFees.holdingLabel')} tone="warning" /> : undefined}
      density="comfortable"
      figure={<Amount align="right" currency={currency} delta locale={locale} size="amountBase" value={sale.realizedGain} />}
      leading={<DateBlock date={transactionDisplayDate(sale.date)} withYear />}
      meta={[sale.financialAssetName, showPortfolio ? sale.portfolioName : null, quantity]}
      testID="portfolio-sale"
      title={sale.symbol}
    >
      <View style={styles.rowFigures}>
        <RowFigure label={t('portfolioSections.realized.proceeds')}><Amount currency={currency} locale={locale} size="amountSmall" value={sale.proceeds} /></RowFigure>
        <RowFigure label={t('portfolioSections.realized.costBasis')}><Amount currency={currency} locale={locale} size="amountSmall" value={sale.costBasis} /></RowFigure>
        <RowFigure label={t('portfolioSections.realized.heldSince')}><Text variant="label">{heldSince}</Text></RowFigure>
      </View>
    </ListRow>
  )
}

/**
 * Web's `PortfolioClosedPositions`: the assets sold in full, which are no longer among the holdings,
 * with what each made or lost over its lifetime. Nothing when there are none.
 */
export function ClosedPositionsSection({ gains, locale }: { gains: PortfolioResourceState<RealizedGainsDto>; locale: string }) {
  const { t } = useTranslation()
  if (gains.status !== 'loaded' || gains.data.closedPositions.length === 0) return null
  const { closedPositions, currencyCode } = gains.data
  return (
    <Section title={t('portfolioSections.closed.title')} variant="open" testID="portfolio-closed-positions">
      <Text tone="muted" variant="meta">{t('portfolioSections.closed.description')}</Text>
      <List divided>
        {closedPositions.map((position) => <ClosedPositionRow currency={currencyCode} key={position.financialAssetKey} locale={locale} position={position} />)}
      </List>
    </Section>
  )
}

function ClosedPositionRow({ position, currency, locale }: { position: ClosedPositionDto; currency: string; locale: string }) {
  const { t } = useTranslation()
  const formatQuantity = useFormatQuantity()
  const moneyLabel = useMoneyLabel()
  const money = (value: number) => moneyLabel(value, { locale, currency })
  const sold = formatQuantity(position.quantity, { locale, maximumFractionDigits: 6 })
  const lastSale = formatTransactionDate(position.lastSaleDate, locale, DAY)
  return (
    <ListRow
      accessibilityLabel={[
        position.symbol,
        position.financialAssetName,
        `${t('portfolioSections.closed.sold')} ${sold}`,
        `${t('portfolioSections.realized.gain')} ${money(position.realizedGain)}`,
        `${t('portfolioSections.realized.proceeds')} ${money(position.proceeds)}`,
        `${t('portfolioSections.realized.costBasis')} ${money(position.costBasis)}`,
        `${t('portfolioSections.closed.lastSale')} ${lastSale}`,
      ].join(', ')}
      density="comfortable"
      figure={<Amount align="right" currency={currency} delta locale={locale} size="amountBase" value={position.realizedGain} />}
      leading={<EntityMark {...assetMark(position.symbol, position.financialAssetLogoUrl)} />}
      meta={[position.financialAssetName]}
      testID="portfolio-closed-position"
      title={position.symbol}
    >
      <View style={styles.rowFigures}>
        <RowFigure label={t('portfolioSections.closed.sold')}><Text variant="amountSmall">{sold}</Text></RowFigure>
        <RowFigure label={t('portfolioSections.realized.proceeds')}><Amount currency={currency} locale={locale} size="amountSmall" value={position.proceeds} /></RowFigure>
        <RowFigure label={t('portfolioSections.realized.costBasis')}><Amount currency={currency} locale={locale} size="amountSmall" value={position.costBasis} /></RowFigure>
        <RowFigure label={t('portfolioSections.closed.lastSale')}><Text variant="label">{lastSale}</Text></RowFigure>
      </View>
    </ListRow>
  )
}

const { spacing } = themeTokens

const styles = StyleSheet.create({
  rowFigures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[4], rowGap: spacing[1], paddingTop: spacing[2] },
  // With large text the figure goes under its label instead of off the screen.
  rowFigure: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing[1], maxWidth: '100%' },
  hug: { alignSelf: 'flex-start' },
})
