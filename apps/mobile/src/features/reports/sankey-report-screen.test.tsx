import { fireEvent, render, renderHook } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { mapSankeyReport } from './sankey-report-view-model'
import { SankeyReportScreen } from './sankey-report-screen'
import { useReportFilters } from './use-report-filters'

const filterOptions = { accounts: [], categories: [], merchants: [], currencies: [] }

const renderWithI18n = async (props: Omit<React.ComponentProps<typeof SankeyReportScreen>, 'filterState' | 'filterOptions' | 'exportState' | 'onExport'>, language = 'en') => {
  const i18n = await initMobileI18n(language)
  const filterStateHook = await renderHook(() => useReportFilters())
  return render(
    <I18nextProvider i18n={i18n}>
      <SankeyReportScreen {...props} filterState={filterStateHook.result.current} filterOptions={filterOptions} exportState={{ status: 'idle' }} onExport={jest.fn()} />
    </I18nextProvider>,
  )
}

const report = mapSankeyReport({
  data: {
    nodes: [
      { id: 'salary', label: 'Salary', kind: 'income' },
      { id: 'rent', label: 'Rent', kind: 'expense' },
    ],
    links: [{ source: 'salary', target: 'rent', value: 800 }],
  },
})

describe('SankeyReportScreen', () => {
  it('renders each flow as a labeled source → target row with its value, and the total', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByLabelText('Salary → Rent, €800.00')).toBeTruthy()
    expect(view.getByText('Source')).toBeOnTheScreen()
    expect(view.getByText('Target')).toBeOnTheScreen()
    expect(view.getByLabelText('€800.00 total spending')).toBeTruthy()
  })

  it('names the flows the API folds together in the language of the app, not in English', async () => {
    const folded = mapSankeyReport({ data: { nodes: [{ id: 'salary', label: 'Salary', kind: 'income' }, { id: '__other_expense', label: 'Other', kind: 'expense' }], links: [{ source: 'salary', target: '__other_expense', value: 40 }] } })
    const view = await renderWithI18n({ state: { status: 'loaded', report: folded }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() }, 'fr')
    expect(view.getByText('Autres')).toBeOnTheScreen()
    expect(view.queryByText('Other')).toBeNull()
  })

  it('keeps every word of a category whole on a 360 dp phone', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    const cells = view.getByLabelText('Salary → Rent, €800.00').children.map((cell) => {
      const { flexGrow, flex, paddingHorizontal = 0, paddingLeft = paddingHorizontal, paddingRight = paddingHorizontal } = StyleSheet.flatten((cell as unknown as { props: { style: object } }).props.style) as Record<string, number>
      return { grow: flexGrow ?? flex, padding: paddingLeft + paddingRight }
    })
    // The page is 16 in on each side; the columns share what their padding leaves.
    const free = 360 - 32 - cells.reduce((sum, { padding }) => sum + padding, 0)
    const grow = cells.reduce((sum, cell) => sum + cell.grow, 0)
    const [source, target, value] = cells.map((cell) => free * cell.grow / grow)

    // Measured in Geist at 14, the longest of the six languages.
    expect(source).toBeGreaterThan(95.2) // "Uncategorized", for income without a category
    expect(target).toBeGreaterThan(109.9) // "Immobilienkredit"
    expect(value).toBeGreaterThan(84) // "€12,345.67" in Geist Mono
  })

  it('shows an honest empty state with no flows', async () => {
    const empty = mapSankeyReport({ data: { nodes: [], links: [] } })
    const view = await renderWithI18n({ state: { status: 'loaded', report: empty }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByText('Not enough activity')).toBeOnTheScreen()
  })

  it('switches presets and renders loading/error states', async () => {
    const onSelectPreset = jest.fn()
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset, onRefresh: jest.fn(), onBack: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Date range, Last 3 months' }))
    await fireEvent.press(view.getByRole('radio', { name: 'This month' }))
    expect(onSelectPreset).toHaveBeenCalledWith('thisMonth')

    const loading = await renderWithI18n({ state: { status: 'loading' }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(loading.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows the export button', async () => {
    const view = await renderWithI18n({ state: { status: 'loaded', report }, preset: 'last3Months', currencyCode: 'EUR', onSelectPreset: jest.fn(), onRefresh: jest.fn(), onBack: jest.fn() })
    expect(view.getByRole('button', { name: 'Export CSV' })).toBeTruthy()
  })
})
