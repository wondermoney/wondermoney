import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { createQueryClient } from '@/lib/query/query-client'
import { PrivacyModeProvider } from '@/test/privacy-mode'

import { type RealizedDisposalDto, realizedGainsResponseSchema } from './portfolios-contract'
import { RealizedGainsSection } from './realized-gains-sections'
import { useRealizedGains } from './use-realized-gains'

const mockRead = jest.fn()
const mockRuntime = { epochId: 7, apiClient: { read: mockRead } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
jest.mock('@/lib/telemetry/error-reporting', () => ({ captureError: jest.fn() }))

/** What the share sheet was handed: each file's name and its text. */
const mockShared: { name: string; text: string }[] = []
const mockShareSheet = jest.fn()
jest.mock('expo-crypto', () => ({ randomUUID: () => 'one' }))
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  Directory: jest.fn().mockImplementation(() => ({
    create: jest.fn(),
    delete: jest.fn(),
    createFile: (name: string) => ({ uri: name, write: (text: string) => { mockShared.push({ name, text }) } }),
  })),
}))
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: (...args: unknown[]) => mockShareSheet(...args) }))

const sale = (overrides: Partial<RealizedDisposalDto>): RealizedDisposalDto => ({
  costBasis: 400, currencyCode: 'EUR', date: '2026-03-02T00:00:00.000Z', financialAssetName: 'Example, Inc.', holdingPeriodStart: '2024-01-15T00:00:00.000Z',
  portfolioName: 'Broker', proceeds: 540.125, quantity: 0.0000001, realizedGain: 140.125, symbol: 'EXMPL', transactionKey: 1, ...overrides,
})
const anaSales = [
  sale({}),
  sale({ transactionKey: 2, date: '2025-11-03T00:00:00.000Z', symbol: '=1+1', portfolioName: '@home', currencyCode: 'JPY', proceeds: 3250.5, costBasis: null, realizedGain: null, holdingPeriodStart: null }),
]
const brunoSales = [sale({ transactionKey: 3, date: '2026-05-04T00:00:00.000Z', symbol: 'OTHR', financialAssetName: 'Other', portfolioName: 'Second' })]

/** The API: the sales of the portfolio or members asked about, in the year asked for. */
function answer({ path }: { path: string }) {
  const asked = new URL(path, 'https://example.test').searchParams
  const all = asked.get('memberKeys') === '12' ? brunoSales : asked.has('portfolioId') ? anaSales : [...anaSales, ...brunoSales]
  const yearOf = ({ date }: RealizedDisposalDto) => Number(date.slice(0, 4))
  const disposals = asked.has('year') ? all.filter((item) => String(yearOf(item)) === asked.get('year')) : all
  return realizedGainsResponseSchema.parse({
    byYear: [...new Set(all.map(yearOf))].sort().map((year) => ({ year })),
    closedPositions: [], currencyCode: 'EUR', disposals, totals: { costBasis: 0, proceeds: 0, realizedGain: 0, sales: disposals.length },
  })
}

let client: QueryClient
function Sales({ portfolioId = null, member }: { portfolioId?: number | null; member?: string }) {
  const gains = useRealizedGains(portfolioId, { enabled: true, member })
  return <RealizedGainsSection gains={gains.model} locale="en" showPortfolio={portfolioId === null} />
}

async function show(node: React.ReactElement, { locale = 'en', hidden = false } = {}) {
  const i18n = await initMobileI18n(locale)
  const wrap = (child: React.ReactElement) => (
    <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><PrivacyModeProvider hidden={hidden}>{child}</PrivacyModeProvider></I18nextProvider></QueryClientProvider>
  )
  const view = await render(wrap(node))
  return { ...view, i18n, change: (child: React.ReactElement) => view.rerender(wrap(child)) }
}
const exportLabel = { name: 'Export CSV' }
const lines = () => mockShared.at(-1)!.text.split('\n')

describe('the CSV of realized gains', () => {
  beforeEach(() => {
    client = createQueryClient()
    mockShared.length = 0
    mockRead.mockReset().mockImplementation(async (endpoint: { path: string }) => answer(endpoint))
    mockShareSheet.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => { client.clear() })

  // `apps/web/components/portfolio/realized-gains-file.test.tsx` expects the same lines of web's
  // file: the columns are translated in each app, and the file must be the same in both.
  it.each([
    ['en', 'Date,Portfolio,Asset,Name,Quantity,Proceeds,Cost basis,Realized gain,Currency,Held since'],
    ['pt-PT', 'Data,Portefólio,Ativo,Nome,Quantidade,Valor da venda,Custo de aquisição,Ganho realizado,Moeda,Detido desde'],
    ['es', 'Fecha,Cartera,Activo,Nombre,Cantidad,Importe de la venta,Coste de adquisición,Ganancia realizada,Moneda,En cartera desde'],
    ['it', 'Data,Portafoglio,Titolo,Nome,Quantità,Ricavato,Prezzo di carico,Plusvalenza realizzata,Valuta,Detenuto dal'],
    ['fr', 'Date,Portefeuille,Actif,Nom,Quantité,Produit de la vente,Prix de revient,Plus ou moins-value réalisée,Devise,Détenu depuis'],
    ['de', 'Datum,Portfolio,Wertpapier,Name,Anzahl,Verkaufserlös,Einstandswert,Realisierter Gewinn,Währung,Gehalten seit'],
  ])('is the file web downloads (%s)', async (locale, header) => {
    const view = await show(<Sales portfolioId={3} />, { locale })
    await fireEvent.press(await view.findByRole('button', { name: view.i18n.t('reports.exportCsv') }))
    await waitFor(() => expect(mockShareSheet).toHaveBeenCalledTimes(1))
    expect(mockShared).toEqual([{
      name: 'realized-gains-all-years.csv',
      text: [
        `\uFEFF${header}`,
        '2026-03-02,Broker,EXMPL,"Example, Inc.",0.0000001,540.13,400.00,140.13,EUR,2024-01-15',
        '2025-11-03,\'@home,\'=1+1,"Example, Inc.",0.0000001,3251,,,JPY,',
      ].join('\n'),
    }])
  })

  it('follows the chosen year and the member filter', async () => {
    const view = await show(<Sales />)
    await fireEvent.press(await view.findByRole('button', exportLabel))
    await waitFor(() => expect(mockShareSheet).toHaveBeenCalledTimes(1))
    expect(lines()).toHaveLength(4)

    await fireEvent.press(view.getByRole('tab', { name: '2025' }))
    await fireEvent.press(await view.findByRole('button', exportLabel))
    await waitFor(() => expect(mockShareSheet).toHaveBeenCalledTimes(2))
    expect(mockShared.at(-1)!.name).toBe('realized-gains-2025.csv')
    expect(lines().slice(1).map((line) => line.slice(0, 10))).toEqual(['2025-11-03'])

    await view.change(<Sales member="12" />)
    await fireEvent.press(await view.findByRole('button', exportLabel))
    await waitFor(() => expect(mockShareSheet).toHaveBeenCalledTimes(3))
    expect(mockShared.at(-1)!.name).toBe('realized-gains-all-years.csv')
    expect(lines().slice(1).map((line) => line.split(',')[1])).toEqual(['Second'])
  })

  it('is not offered while a year loads, or after it failed to load', async () => {
    const view = await show(<Sales portfolioId={3} />)
    await view.findByRole('button', exportLabel)

    let fail: (error: Error) => void = () => undefined
    mockRead.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))
    await fireEvent.press(view.getByRole('tab', { name: '2025' }))
    expect(view.queryByRole('button', exportLabel)).toBeNull()

    await act(async () => { fail(new ApiError('network')) })
    expect(await view.findByRole('alert')).toBeOnTheScreen()
    expect(view.queryByRole('button', exportLabel)).toBeNull()
  })

  it('is taken away when reading the sales again fails, until that works', async () => {
    const view = await show(<Sales portfolioId={3} />)
    await view.findByRole('button', exportLabel)

    mockRead.mockRejectedValue(new ApiError('network'))
    await act(async () => { await client.refetchQueries() })
    await waitFor(() => expect(view.queryByRole('button', exportLabel)).toBeNull())
    expect(view.getAllByTestId('portfolio-sale')).toHaveLength(2)

    mockRead.mockImplementation(async (endpoint: { path: string }) => answer(endpoint))
    await act(async () => { await client.refetchQueries() })
    expect(await view.findByRole('button', exportLabel)).toBeOnTheScreen()
  })

  it('is not offered without a sale', async () => {
    mockRead.mockResolvedValue({ byYear: [{ year: 2025 }], closedPositions: [], currencyCode: 'EUR', disposals: [], totals: { costBasis: 0, proceeds: 0, realizedGain: 0, sales: 0 } })
    const view = await show(<Sales portfolioId={3} />)
    expect(await view.findByText('No sales in this year.')).toBeOnTheScreen()
    expect(view.queryByRole('button', exportLabel)).toBeNull()
  })

  it('says when the share failed, and can be tried again', async () => {
    mockShareSheet.mockRejectedValueOnce(new Error('Share unavailable'))
    const view = await show(<Sales portfolioId={3} />)
    await fireEvent.press(await view.findByRole('button', exportLabel))
    expect(await view.findByRole('alert')).toHaveTextContent('Could not export these sales. Try again.')

    await fireEvent.press(view.getByRole('button', exportLabel))
    await waitFor(() => expect(view.queryByRole('alert')).toBeNull())
    expect(mockShareSheet).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failure for another year', async () => {
    mockShareSheet.mockRejectedValueOnce(new Error('Share unavailable'))
    const view = await show(<Sales portfolioId={3} />)
    await fireEvent.press(await view.findByRole('button', exportLabel))
    await view.findByRole('alert')
    await fireEvent.press(view.getByRole('tab', { name: '2025' }))
    await view.findByRole('button', exportLabel)
    expect(view.queryByRole('alert')).toBeNull()
  })

  // The sheet answers the same whether the file went somewhere or the sheet was just closed.
  it('is ready again, with no error, once the sheet is closed', async () => {
    let close: () => void = () => undefined
    mockShareSheet.mockImplementation(() => new Promise<void>((resolve) => { close = resolve }))
    const view = await show(<Sales portfolioId={3} />)
    await fireEvent.press(await view.findByRole('button', exportLabel))
    expect(await view.findByRole('button', { name: 'Exporting…' })).toBeDisabled()
    await act(async () => { close() })
    expect(view.getByRole('button', exportLabel)).toBeEnabled()
    expect(view.queryByRole('alert')).toBeNull()
  })

  // As a report's file: hiding amounts is for the screen, and the file is what was asked for.
  it('holds the amounts while they are hidden on the screen', async () => {
    const view = await show(<Sales portfolioId={3} />, { hidden: true })
    await waitFor(() => expect(view.getAllByTestId('portfolio-sale')[0]!.props.accessibilityLabel).not.toContain('540'))
    await fireEvent.press(view.getByRole('button', exportLabel))
    await waitFor(() => expect(mockShareSheet).toHaveBeenCalledTimes(1))
    expect(lines()[1]).toContain('540.13')
  })
})
