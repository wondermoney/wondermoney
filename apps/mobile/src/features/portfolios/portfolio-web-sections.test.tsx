import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { inTimeZone } from '@/test/time-zone'

import type { PortfolioAllocationDto, RealizedDisposalDto, RealizedGainsDto } from './portfolios-contract'
import { ClosedPositionsSection, RealizedGainsSection } from './realized-gains-sections'
import { TargetAllocationSection } from './target-allocation-section'
import { UpcomingDividendsSection } from './upcoming-dividends-section'
import type { RealizedGainsModel } from './use-realized-gains'

async function show(node: React.ReactNode, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

const sale = (overrides: Partial<RealizedDisposalDto> = {}): RealizedDisposalDto => ({
  costBasis: 400, currencyCode: 'EUR', date: '2026-03-02T00:00:00.000Z', financialAssetName: 'Apple', holdingPeriodStart: '2024-01-15T00:00:00.000Z',
  portfolioName: 'Broker', proceeds: 500, quantity: 5, realizedGain: 100, symbol: 'AAPL', transactionKey: 1, ...overrides,
})
const report = (overrides: Partial<RealizedGainsDto> = {}): RealizedGainsDto => ({
  byYear: [{ year: 2025 }, { year: 2026 }], closedPositions: [], currencyCode: 'EUR', disposals: [sale()],
  totals: { costBasis: 400, proceeds: 500, realizedGain: 100, sales: 1 }, ...overrides,
})
const gainsOf = (data: RealizedGainsDto, overrides: Partial<RealizedGainsModel> = {}): RealizedGainsModel => ({
  lifetime: { status: 'loaded', data }, selected: { status: 'loaded', data }, years: data.byYear.map(({ year }) => year).reverse(), year: null, outdated: false, onSelectYear: jest.fn(), onRetry: jest.fn(), ...overrides,
})

describe('realized gains', () => {
  // A sale's day is a calendar day at UTC midnight: west of UTC it must not slip to the day before.
  inTimeZone('America/New_York')

  it('shows the totals and each sale with what went into it', async () => {
    const data = report({ disposals: [sale(), sale({ transactionKey: 2, symbol: 'MSFT', realizedGain: -25, proceeds: 75, costBasis: 100 })], totals: { costBasis: 500, proceeds: 575, realizedGain: 75, sales: 2 } })
    const view = await show(<RealizedGainsSection gains={gainsOf(data)} locale="en" showPortfolio />)
    expect(within(view.getByTestId('portfolio-realized-gain')).getByText('+€75.00')).toBeOnTheScreen()
    expect(within(view.getByTestId('portfolio-realized-proceeds')).getByText('€575.00')).toBeOnTheScreen()
    expect(within(view.getByTestId('portfolio-realized-cost')).getByText('€500.00')).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-realized-sales').props.accessibilityLabel).toBe('Sales, 2')
    const [gain, loss] = view.getAllByTestId('portfolio-sale')
    expect(gain!.props.accessibilityLabel).toBe('AAPL, Apple, Mar 2, 2026, Broker, Quantity 5, Realized gain €100.00, Proceeds €500.00, Cost basis €400.00, Held since Jan 15, 2024')
    expect(within(loss!).getByText('-€25.00')).toBeOnTheScreen()
    // With large text the date goes under its label instead of off the screen.
    expect(within(gain!).getByText('Held since').parent).toHaveStyle({ flexWrap: 'wrap', maxWidth: '100%' })
  })

  it('offers the years newest first and asks for the one pressed', async () => {
    const gains = gainsOf(report())
    const view = await show(<RealizedGainsSection gains={gains} locale="en" showPortfolio={false} />)
    expect(view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['All years', '2026', '2025'])
    await fireEvent.press(view.getByRole('tab', { name: '2025' }))
    expect(gains.onSelectYear).toHaveBeenCalledWith(2025)
    expect(view.getByTestId('portfolio-sale').props.accessibilityLabel).not.toContain('Broker')
  })

  it('leaves an unknown gain unknown, in the sale\'s own currency, and says what the totals leave out', async () => {
    const data = report({ disposals: [sale({ costBasis: null, realizedGain: null, currencyCode: 'USD', proceeds: 120, feeConversionIncomplete: true })], completeness: { currencyCode: 'EUR', isComplete: false, unconvertedTransactions: 1, unconvertedCurrencies: ['USD'] } })
    const view = await show(<RealizedGainsSection gains={gainsOf(data)} locale="en" showPortfolio={false} />)
    const row = view.getByTestId('portfolio-sale')
    expect(within(row).getAllByText('—')).toHaveLength(2)
    expect(within(row).getByText('$120.00')).toBeOnTheScreen()
    expect(view.getByTestId('portfolio-realized-unconverted')).toHaveTextContent(/USD/)
    expect(view.getByTestId('fee-conversion-notice-gains')).toBeOnTheScreen()
  })

  it('opens long lists a page at a time', async () => {
    const data = report({ disposals: Array.from({ length: 45 }, (_, index) => sale({ transactionKey: index + 1 })) })
    const view = await show(<RealizedGainsSection gains={gainsOf(data)} locale="en" showPortfolio={false} />)
    expect(view.getAllByTestId('portfolio-sale')).toHaveLength(20)
    await fireEvent.press(view.getByRole('button', { name: 'Show 20 more' }))
    await fireEvent.press(view.getByRole('button', { name: 'Show 5 more' }))
    expect(view.getAllByTestId('portfolio-sale')).toHaveLength(45)
    expect(view.queryByTestId('portfolio-realized-more')).toBeNull()
  })

  it('shows nothing while it loads or without a sale, and says when it failed', async () => {
    const none = await show(<RealizedGainsSection gains={gainsOf(report({ byYear: [], disposals: [] }))} locale="en" showPortfolio={false} />)
    expect(none.toJSON()).toBeNull()
    const loading = await show(<RealizedGainsSection gains={gainsOf(report(), { lifetime: { status: 'loading' }, years: [] })} locale="en" showPortfolio={false} />)
    expect(loading.toJSON()).toBeNull()
    const failed = await show(<RealizedGainsSection gains={gainsOf(report(), { lifetime: { status: 'error' }, selected: { status: 'error' }, years: [] })} locale="en" showPortfolio={false} />)
    expect(failed.getByRole('alert')).toHaveTextContent(/Could not load/)
  })

  it('tries again when its sales or the dividends failed to load', async () => {
    const gains = gainsOf(report(), { lifetime: { status: 'error' }, selected: { status: 'error' }, years: [] })
    const sales = await show(<RealizedGainsSection gains={gains} locale="en" showPortfolio={false} />)
    await fireEvent.press(sales.getByRole('button', { name: 'Retry' }))
    expect(gains.onRetry).toHaveBeenCalledTimes(1)
    await sales.unmount()
    const onRetry = jest.fn()
    const upcoming = await show(<UpcomingDividendsSection available calendar={{ status: 'error' }} locale="en" onRetry={onRetry} />)
    await fireEvent.press(upcoming.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('keeps the year choice when that year fails to load', async () => {
    const view = await show(<RealizedGainsSection gains={gainsOf(report(), { year: 2025, selected: { status: 'error' } })} locale="en" showPortfolio={false} />)
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByRole('tab', { name: 'All years' })).toBeOnTheScreen()
  })

  it('lists the positions sold in full, and nothing without one', async () => {
    const closed = { costBasis: 1000, financialAssetKey: 8, financialAssetLogoUrl: null, financialAssetName: 'Tesla', lastSaleDate: '2025-11-03T00:00:00.000Z', proceeds: 700, quantity: 2.5, realizedGain: -300, sales: 2, symbol: 'TSLA' }
    const view = await show(<ClosedPositionsSection gains={{ status: 'loaded', data: report({ closedPositions: [closed] }) }} locale="en" />)
    expect(view.getByTestId('portfolio-closed-position').props.accessibilityLabel).toBe('TSLA, Tesla, Sold 2.5, Realized gain -€300.00, Proceeds €700.00, Cost basis €1,000.00, Last sale Nov 3, 2025')
    const none = await show(<ClosedPositionsSection gains={{ status: 'loaded', data: report() }} locale="en" />)
    expect(none.toJSON()).toBeNull()
  })
})

describe('target allocation', () => {
  const allocation = (overrides: Partial<PortfolioAllocationDto> = {}): PortfolioAllocationDto => ({
    byAssetClass: [{ type: 'Equities', percentage: 100, value: 100 }], byType: [], unclassifiedHoldings: [], ...overrides,
  })
  const drift = [
    { assetClass: 'Equities', currentPct: 70, targetPct: 50, driftPts: 20 },
    { assetClass: 'Fixed Income', currentPct: 10, targetPct: 20, driftPts: -10 },
    { assetClass: 'Crypto', currentPct: 8, targetPct: 5, driftPts: 3 },
    { assetClass: 'Unclassified', currentPct: 1, targetPct: 0, driftPts: 1 },
  ]
  /** For clients that have no words of their own for it. */
  const guidanceText = 'Directing future contributions toward Fixed Income could reduce this drift over time.'

  it('sets each class against its target, by the words web uses', async () => {
    const onEdit = jest.fn()
    const view = await show(<TargetAllocationSection allocation={{ status: 'loaded', data: allocation({ driftRows: drift, guidanceText }) }} hasTarget locale="en" onEdit={onEdit} />)
    expect(view.getAllByTestId('portfolio-target-row').map((row) => row.props.accessibilityLabel)).toEqual([
      'Equities, Current 70.0% · Target 50.0%, Drift +20.0%, Overweight',
      'Fixed income, Current 10.0% · Target 20.0%, Drift -10.0%, Underweight',
      'Crypto, Current 8.0% · Target 5.0%, Drift +3.0%',
      'Unclassified, Current 1.0% · Target 0.0%, Drift +1.0%, On target',
    ])
    expect(view.getByText('Future contributions to Fixed income could reduce this drift over time.')).toBeOnTheScreen()
    expect(view.getByText('Educational only — not investment advice.')).toBeOnTheScreen()
    // The target is at the end of the line, so a long one wraps rather than losing it.
    expect(view.getByText('Current 70.0% · Target 50.0%').props.numberOfLines).toBeUndefined()
    await fireEvent.press(view.getByRole('button', { name: 'Edit target allocation' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('translates the classes and the guidance, not the API\'s English sentence', async () => {
    const view = await show(<TargetAllocationSection allocation={{ status: 'loaded', data: allocation({ driftRows: drift, guidanceText }) }} hasTarget locale="de" />, 'de')
    expect(view.getByText('Aktien')).toBeOnTheScreen()
    expect(view.getByText('Ohne Anlageklasse')).toBeOnTheScreen()
    expect(view.getByText('Künftige Einzahlungen in Anleihen könnten diese Abweichung mit der Zeit verringern.')).toBeOnTheScreen()
    expect(view.queryByText(guidanceText)).toBeNull()
    // Someone who can only read is offered no edit.
    expect(view.queryByRole('button')).toBeNull()
  })

  it('names two classes below target, none of three, and says nothing of none', async () => {
    const guidance = (drifts: [string, number][]) => show(<TargetAllocationSection allocation={{ status: 'loaded', data: allocation({ driftRows: drifts.map(([assetClass, driftPts]) => ({ assetClass, currentPct: 20 + driftPts, targetPct: 20, driftPts })) }) }} hasTarget locale="en" />)
    expect((await guidance([['Cash & Equivalents', -7], ['Fixed Income', -9]])).getByText('Future contributions to Fixed income and to Cash & equivalents could reduce this drift over time.')).toBeOnTheScreen()
    expect((await guidance([['Crypto', -7], ['Fixed Income', -9], ['Equities', -6]])).getByText('Future contributions to your underweight asset classes could reduce this drift over time.')).toBeOnTheScreen()
    expect((await guidance([['Equities', 5], ['Fixed Income', -5]])).queryByText('Educational only — not investment advice.')).toBeNull()
  })

  it('offers to set a target only to who can, once something is held', async () => {
    const onEdit = jest.fn()
    const loaded = { status: 'loaded' as const, data: allocation() }
    const view = await show(<TargetAllocationSection allocation={loaded} hasTarget={false} locale="en" onEdit={onEdit} />)
    await fireEvent.press(view.getByRole('button', { name: 'Set a target allocation' }))
    expect(onEdit).toHaveBeenCalledTimes(1)
    const reader = await show(<TargetAllocationSection allocation={loaded} hasTarget={false} locale="en" />)
    expect(reader.toJSON()).toBeNull()
    const nothingHeld = await show(<TargetAllocationSection allocation={{ status: 'loaded', data: allocation({ byAssetClass: [] }) }} hasTarget={false} locale="en" onEdit={onEdit} />)
    expect(nothingHeld.toJSON()).toBeNull()
  })

  it('names the holdings the comparison leaves out', async () => {
    const view = await show(<TargetAllocationSection allocation={{ status: 'loaded', data: allocation({ unclassifiedHoldings: [{ name: 'Gold bar', value: 10 }] }) }} hasTarget={false} locale="en" />)
    expect(view.getByTestId('portfolio-unclassified')).toHaveTextContent(/Unclassified holdings.*Gold bar/)
  })
})

describe('upcoming dividends', () => {
  const calendar = (dividends: { date: string; symbol: string }[], dividendsStatus?: 'complete' | 'partial' | 'failed') => ({ status: 'loaded' as const, data: { dividends, dividendsStatus } })

  it('lists what is still to come, soonest first', async () => {
    const view = await show(<UpcomingDividendsSection available calendar={calendar([{ date: '2999-02-01', symbol: 'MSFT' }, { date: '2000-01-01', symbol: 'OLD' }, { date: '2999-01-15', symbol: 'AAPL' }])} locale="en" />)
    expect(view.getAllByTestId('portfolio-upcoming-dividend').map((row) => row.props.accessibilityLabel)).toEqual(['AAPL, Dividend, Jan 15, 2999', 'MSFT, Dividend, Feb 1, 2999'])
  })

  it('says none is scheduled only when the server would know', async () => {
    const known = await show(<UpcomingDividendsSection available calendar={calendar([])} locale="en" />)
    expect(known.getByText('No dividends scheduled.')).toBeOnTheScreen()
    const unknown = await show(<UpcomingDividendsSection available={false} calendar={{ status: 'loading' }} locale="en" />)
    expect(unknown.getByText('Market data unavailable')).toBeOnTheScreen()
    expect(unknown.queryByText('No dividends scheduled.')).toBeNull()
  })

  it('says a failed lookup failed, and offers to try again', async () => {
    const onRetry = jest.fn()
    const view = await show(<UpcomingDividendsSection available calendar={calendar([], 'failed')} locale="en" onRetry={onRetry} />)
    expect(view.getByRole('alert')).toHaveTextContent(/Could not load/)
    expect(view.queryByText('No dividends scheduled.')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows what it found when some holdings could not be checked, and says so', async () => {
    const onRetry = jest.fn()
    const found = await show(<UpcomingDividendsSection available calendar={calendar([{ date: '2999-01-15', symbol: 'AAPL' }], 'partial')} locale="en" onRetry={onRetry} />)
    expect(found.getAllByTestId('portfolio-upcoming-dividend')).toHaveLength(1)
    expect(found.getByText('Some holdings couldn’t be checked, so a dividend may be missing.')).toBeOnTheScreen()
    await fireEvent.press(found.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    await found.unmount()
    const none = await show(<UpcomingDividendsSection available calendar={calendar([], 'partial')} locale="en" />)
    expect(none.getByText('Some holdings couldn’t be checked. No dividends are scheduled for the others.')).toBeOnTheScreen()
    expect(none.queryByText('No dividends scheduled.')).toBeNull()
  })
})
