import { fireEvent, render, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { TransactionImportColumnsScreen, type TransactionImportColumnsScreenProps } from './transaction-import-columns-screen'
import type { StatementMapping, StatementPreviewDto } from './transaction-import-contract'
import type { TransactionImportColumnsPhase } from './use-transaction-import'

jest.mock('@/features/auth/use-resend-verification-email', () => ({ useResendVerificationEmail: () => ({ isError: false, isPending: false, mutate: jest.fn() }) }))

const mapping: StatementMapping = { columns: { date: 0, description: 1, amount: 2 }, dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 0, invertAmounts: false }
const preview: StatementPreviewDto = {
  ambiguousDateFormat: false,
  firstDate: '2026-01-02',
  headers: ['Data', 'Texto', 'Valor', 'Saldo'],
  invalidRows: 0,
  lastDate: '2026-01-31',
  mapping,
  sample: [
    { amount: -5.5, currency: 'EUR', date: '2026-01-02', description: 'Coffee' },
    { amount: 1500, currency: 'EUR', date: '2026-01-31', description: '' },
  ],
  source: 'columns',
  totalRows: 12,
}
const missing: StatementMapping = { ...mapping, columns: {} }
const notFound: StatementPreviewDto = { ...preview, firstDate: undefined, lastDate: undefined, mapping: missing, sample: [], source: 'none', totalRows: 0 }

async function renderScreen(state: Partial<TransactionImportColumnsPhase> = {}, overrides: Partial<TransactionImportColumnsScreenProps> = {}, locale: 'de' | 'en' | 'es' | 'fr' | 'it' | 'pt-PT' = 'en') {
  const i18n = await initMobileI18n(locale)
  const props: TransactionImportColumnsScreenProps = {
    state: { phase: 'columns', fileName: 'january.xlsx', preview, mapping, matched: mapping, busy: null, failure: null, unmatched: null, ...state },
    locale,
    onMappingChange: jest.fn(),
    onRetryRead: jest.fn(),
    onRetryMatch: jest.fn(),
    onContinue: jest.fn(),
    onChooseAnother: jest.fn(),
    onBack: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><TransactionImportColumnsScreen {...props} /></I18nextProvider>)
  return { view, props }
}

type View = Awaited<ReturnType<typeof renderScreen>>['view']
async function pick(view: View, field: RegExp, option: string) {
  await fireEvent.press(view.getByRole('button', { name: field }))
  await fireEvent.press(view.getByRole('radio', { name: option }))
}

jest.mock('@/lib/server/use-instance', () => ({ useSupportEmail: () => null }))

describe('TransactionImportColumnsScreen', () => {
  it('shows how many transactions were found, their dates and the first rows', async () => {
    const { view, props } = await renderScreen()
    expect(view.getByText('january.xlsx')).toBeOnTheScreen()
    expect(view.getByText('12 transactions, Jan 2, 2026 to Jan 31, 2026')).toBeOnTheScreen()
    expect(view.getByText("Columns found from the file's names and values.")).toBeOnTheScreen()
    const sample = within(view.getByTestId('transaction-import-sample'))
    expect(sample.getByText('Coffee')).toBeOnTheScreen()
    expect(sample.getByText('Jan 2, 2026')).toBeOnTheScreen()
    expect(sample.getByText('—')).toBeOnTheScreen()
    // Found: the pickers wait behind "Adjust columns".
    expect(view.queryByTestId('transaction-import-column-pickers')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Review transactions' }))
    expect(props.onContinue).toHaveBeenCalled()
  })

  it.each([
    ['en', /12 transactions/],
    ['es', /12 transacciones/],
    ['fr', /12 transactions/],
    ['de', /12 Transaktionen/],
    ['it', /12 transazioni/],
    ['pt-PT', /12 transações/],
  ] as const)('reads in %s', async (locale, found) => {
    const { view } = await renderScreen({}, {}, locale)
    expect(view.getByText(found)).toBeOnTheScreen()
  })

  it('asks which column says money in or out when a type is unclear', async () => {
    const { view, props } = await renderScreen({
      preview: { ...notFound, ambiguousDirection: true, headers: ['Date', 'Description', 'Amount', 'Type'] },
      mapping: missing,
    })
    expect(view.getByText(/which amounts are expenses/i)).toBeOnTheScreen()
    await pick(view, /^Money in or out,/, 'Type')
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...missing, columns: { direction: 3 } })
    expect(view.getByRole('button', { name: 'Review transactions' })).toBeDisabled()
  })

  it('exposes an uncertain number format and lets the person correct it before review', async () => {
    const { view, props } = await renderScreen({ preview: { ...preview, ambiguousDecimalSeparator: true } })
    expect(view.getByText(/decimal comma/i)).toBeOnTheScreen()
    await pick(view, /^Number format,/, '1,234.56')
    expect(props.onMappingChange).toHaveBeenCalledWith({ ...mapping, decimalSeparator: '.' })
    expect(props.onContinue).not.toHaveBeenCalled()
  })

  it('opens the pickers when the columns were not found, and does not continue without them', async () => {
    const { view } = await renderScreen({ preview: notFound, mapping: missing })
    expect(view.getByText(/We couldn't tell which columns/)).toBeOnTheScreen()
    expect(view.getByTestId('transaction-import-column-pickers')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Date, Choose a column' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).toBeDisabled()
  })

  it('corrects the columns and the formats', async () => {
    const { view, props } = await renderScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Adjust columns' }))
    await pick(view, /^Description,/, 'Saldo')
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...mapping, columns: { date: 0, amount: 2, description: 3 } })
    await pick(view, /^Date format,/, 'Month first (01/31/2026)')
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...mapping, dateFormat: 'MDY' })
    await pick(view, /^Number format,/, '1,234.56')
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...mapping, decimalSeparator: '.' })
    await fireEvent(view.getByRole('switch', { name: 'Spending is shown as a positive amount' }), 'valueChange', true)
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...mapping, invertAmounts: true })
  })

  it('does not read the file again for the column it already uses', async () => {
    const { view, props } = await renderScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Adjust columns' }))
    await pick(view, /^Date,/, 'Data')
    expect(props.onMappingChange).not.toHaveBeenCalled()
  })

  it('offers money out and money in, even before an amount column is known', async () => {
    const { view, props } = await renderScreen({ preview: notFound, mapping: missing })
    await pick(view, /^Amounts,/, 'Money in and money out')
    expect(view.queryByRole('button', { name: /^Amount,/ })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Money in or out,/ })).not.toBeOnTheScreen()
    await pick(view, /^Money out,/, 'Valor')
    expect(props.onMappingChange).toHaveBeenLastCalledWith({ ...missing, columns: { debit: 2 } })
    expect(view.getByRole('button', { name: 'Money in, None' })).toBeOnTheScreen()
  })

  it('says when no row reads with the chosen columns', async () => {
    const { view } = await renderScreen({ preview: { ...notFound, source: 'person', mapping, invalidRows: 12 }, mapping })
    expect(view.getByText(/No transactions could be read with these columns/)).toBeOnTheScreen()
    expect(view.getByText("12 rows couldn't be read and will be skipped.")).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).toBeDisabled()
  })

  it('has no pickers for a file the bank\'s own parser read', async () => {
    const { view } = await renderScreen({ preview: { ...preview, bankName: 'Sample Bank', headers: [], mapping: undefined, source: 'bank' }, mapping: undefined })
    expect(view.getByText('Read as a Sample Bank statement.')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Adjust columns' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).not.toBeDisabled()
  })

  it('hides rows that are not of the chosen columns after a failed read, and offers to read again', async () => {
    const { view, props } = await renderScreen({ failure: { step: 'read', reason: 'network' } })
    expect(view.queryByTestId('transaction-import-sample')).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).toBeDisabled()
    await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
    expect(props.onRetryRead).toHaveBeenCalled()
  })

  it('can be continued again after the import could not start', async () => {
    const { view } = await renderScreen({ failure: { step: 'start', reason: 'network' } })
    expect(view.getByRole('alert')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).not.toBeDisabled()
  })

  it('holds the pickers and the button while the file is read again', async () => {
    const { view } = await renderScreen({ busy: 'reading', preview: notFound })
    expect(view.getByRole('progressbar', { name: 'Reading your file…' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: /^Date,/ })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Review transactions' })).toBeDisabled()
  })

  it('announces how the file reads, then why a read failed', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    announce.mockClear()
    const { view, props } = await renderScreen()
    expect(announce.mock.calls).toEqual([["12 transactions, Jan 2, 2026 to Jan 31, 2026 Columns found from the file's names and values."]])
    const i18n = await initMobileI18n('en')
    const show = (state: Partial<TransactionImportColumnsPhase>) => view.rerender(<I18nextProvider i18n={i18n}><TransactionImportColumnsScreen {...props} state={{ ...props.state, ...state }} /></I18nextProvider>)
    await show({ busy: 'reading' })
    expect(announce).toHaveBeenCalledTimes(1)
    await show({ failure: { step: 'read', reason: 'network' } })
    expect(announce).toHaveBeenLastCalledWith('Check your connection and try again.')
    expect(announce).toHaveBeenCalledTimes(2)
    announce.mockRestore()
  })

  it('says which order dates that could be either are read in, with columns the person picked too', async () => {
    const order = async (dateFormat: StatementMapping['dateFormat'], source: 'columns' | 'person') => {
      const { view } = await renderScreen({ preview: { ...preview, ambiguousDateFormat: true, mapping: { ...mapping, dateFormat }, source } })
      return view.getByText(/could be day first or month first/).props.children as string
    }
    expect(await order('DMY', 'columns')).toMatch(/reading them day first/)
    expect(await order('MDY', 'person')).toMatch(/reading them month first/)
  })

  it('names the WonderMoney template, which has no columns to adjust', async () => {
    const { view } = await renderScreen({ preview: { ...preview, format: 'generic-csv', headers: [], mapping: undefined, source: 'bank' }, mapping: undefined })
    expect(view.getByText(/CSV template/)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Adjust columns' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Review transactions' })).not.toBeDisabled()
  })

  it('goes on to the review, which says why, when no row of the template could be read', async () => {
    const { view, props } = await renderScreen({ preview: { ...notFound, format: 'generic-csv', headers: [], invalidRows: 1, mapping: undefined, source: 'bank' }, mapping: undefined })
    expect(view.getByText(/1 row couldn't be read/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Review transactions' }))
    expect(props.onContinue).toHaveBeenCalledTimes(1)
  })

  describe('when AI did not match the columns', () => {
    const unmatched = { problem: 'email_verification_required', initial: missing, retried: false } as const

    it('offers to match again above the pickers, until rows are read', async () => {
      const { view, props } = await renderScreen({ preview: notFound, mapping: missing, unmatched })
      const texts = view.getAllByText(/^(Try matching again|Adjust columns)$/).map((node) => node.props.children)
      expect(texts).toEqual(['Try matching again', 'Adjust columns'])
      await fireEvent.press(view.getByRole('button', { name: 'Try matching again' }))
      expect(props.onRetryMatch).toHaveBeenCalledTimes(1)

      const read = await renderScreen({ preview: { ...preview, source: 'person' }, unmatched })
      expect(read.view.queryByRole('button', { name: 'Try matching again' })).not.toBeOnTheScreen()
    })

    it.each([
      ['email_verification_required', /isn't verified yet/],
      ['match_failed', /couldn't match the columns/],
    ] as const)('says and announces how a new try ended: %s', async (problem, message) => {
      const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
      const { view } = await renderScreen({ preview: notFound, mapping: missing, unmatched: { ...unmatched, problem, retried: true } })
      expect(view.getByText(message)).toBeOnTheScreen()
      expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(message))
      expect(view.getByRole('button', { name: 'Try matching again' })).not.toBeDisabled()
      announce.mockRestore()
    })

    it('offers the match, not the failed read, once a column is missing again', async () => {
      const failure = { step: 'read', reason: 'network' } as const
      const { view } = await renderScreen({ preview: notFound, mapping: missing, unmatched, failure })
      expect(view.getByRole('button', { name: 'Try matching again' })).toBeOnTheScreen()
      expect(view.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen()

      const complete = await renderScreen({ preview: notFound, mapping, unmatched, failure })
      expect(complete.view.queryByRole('button', { name: 'Try matching again' })).not.toBeOnTheScreen()
      expect(complete.view.getByRole('button', { name: 'Try again' })).toBeOnTheScreen()
    })

    it('holds the pickers while matching', async () => {
      const { view } = await renderScreen({ busy: 'matching', preview: notFound, mapping: missing, unmatched })
      expect(view.getByRole('button', { name: /^Date,/ })).toBeDisabled()
      expect(view.getByRole('button', { name: 'Choose another file' })).not.toBeDisabled()
    })
  })
})
