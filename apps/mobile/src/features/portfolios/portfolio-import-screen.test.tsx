import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Dimensions, Pressable as MockPressable, StyleSheet, Text as MockText } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { previewAfterAssetMappings, previewWithAssetGroups } from './portfolio-import-api-payloads'
import { portfolioImportPreviewResponseSchema } from './portfolio-import-contract'
import { PortfolioImportScreen } from './portfolio-import-screen'
import type { PortfolioImportPhase } from './use-portfolio-import'

const palette = themeTokens.colors.light

// The screen only needs to exercise composition/gating around the review step; the ticker search
// itself (a real network-backed autocomplete) has its own dedicated test at
// portfolio-ticker-search-field.test.tsx, so it's stubbed here to a single deterministic pick.
// (Imports used by a jest.mock factory must be "mock"-prefixed so Jest's hoisting allows them.)
let mockListing: Record<string, unknown> = { symbol: 'XYZ' }
jest.mock('./portfolio-ticker-search-field', () => ({
  PortfolioTickerSearchField: ({ label, onSelect }: { label: string; onSelect: (result: object) => void }) => (
    <MockPressable accessibilityRole="button" accessibilityLabel={label} onPress={() => onSelect(mockListing)}>
      <MockText>{label}</MockText>
    </MockPressable>
  ),
}))

// The notice itself is tested in features/imports; here only that the screen shows it and wires it.
jest.mock('@/features/auth/use-resend-verification-email', () => ({
  useResendVerificationEmail: () => ({ data: undefined, isError: false, isPending: false, mutate: jest.fn() }),
}))

const readyPreview = {
  assetGroups: [], importSessionId: 41, limits: { rowsPerBucket: 25 }, portfolioId: 7,
  rows: { duplicate: [], invalid: [], needsAssetReview: [], ready: [] },
  status: 'ready_to_import' as const,
  summary: { blockingRows: 0, canConfirm: true, duplicateRows: 1, failedRows: 0, importableRows: 3, importedRows: 0, invalidRows: 1, needsAssetReviewRows: 0, readyRows: 3, skippedRows: 0, totalRows: 5 },
}

// Captured API previews: ambiguous (1, recommended EXF.AS), unmatched (2, "ZZZQ") and
// provider-error (3, "Provider Down Corp") groups need review; group 4 matched on its own.
const reviewPreview = portfolioImportPreviewResponseSchema.parse(previewWithAssetGroups)
const holdings = [{ financialAssetId: 1, name: 'Apple', symbol: 'AAPL' }]

async function renderScreen(state: PortfolioImportPhase, overrides: Partial<React.ComponentProps<typeof PortfolioImportScreen>> = {}, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const props: React.ComponentProps<typeof PortfolioImportScreen> = {
    state, onRetryPreview: jest.fn(), onSubmitColumns: jest.fn(), onPickFile: jest.fn(), onConfirm: jest.fn(), onReset: jest.fn(), onRetryMatch: jest.fn(), onBack: jest.fn(),
    onResolveAssetGroups: jest.fn(), resolvingAssetGroups: false, palette, ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><PortfolioImportScreen {...props} /></I18nextProvider>)
  return { view, props, i18n }
}

jest.mock('@/lib/server/use-instance', () => ({ useSupportEmail: () => null }))

describe('PortfolioImportScreen', () => {
  it('says to check the connection when the confirm never left the phone, and keeps the review', async () => {
    const onConfirm = jest.fn()
    const { view } = await renderScreen({ phase: 'review', preview: readyPreview, unsent: true }, { onConfirm })
    expect(view.getByRole('alert')).toHaveTextContent('Check your connection and try again.')
    await fireEvent.press(view.getByRole('button', { name: 'Import transactions' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('offers to choose a file when idle', async () => {
    const onPickFile = jest.fn()
    const { view } = await renderScreen({ phase: 'idle' }, { onPickFile })
    await fireEvent.press(view.getByRole('button', { name: 'Choose CSV file' }))
    expect(onPickFile).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['uploading', 'Uploading file…'],
    ['parsing', 'Reading your file…'],
    ['mapping', 'Matching columns…'],
  ] as const)('shows a progress indicator for the %s phase', async (phase, label) => {
    const { view } = await renderScreen({ phase })
    expect(view.getByRole('progressbar')).toHaveTextContent(label)
  })

  it('offers cancellation while reading and keeps it out of confirmation', async () => {
    const { props, view } = await renderScreen({ phase: 'parsing' })
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    expect(props.onReset).toHaveBeenCalledTimes(1)
  })

  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('rechecks a timed-out preview and offers manual columns in %s', async (locale) => {
    const { view, props, i18n } = await renderScreen({ phase: 'failed', reason: 'timeout' }, { palette: themeTokens.colors.dark }, locale)
    await fireEvent.press(view.getByRole('button', { name: i18n.t('portfolioImport.recheck') }))
    expect(props.onRetryPreview).toHaveBeenCalledTimes(1)
    expect(props.onReset).not.toHaveBeenCalled()
    const manual = await renderScreen({ phase: 'columns', columns: ['Units', 'Cost'], canAskAi: true }, {}, locale)
    expect(manual.view.getByRole('button', { name: i18n.t('portfolioImport.mapping-save') })).toBeDisabled()
    await fireEvent.press(manual.view.getByRole('button', { name: i18n.t('portfolioImport.ai-action') }))
    expect(manual.props.onRetryMatch).toHaveBeenCalledTimes(1)
  })

  describe('a file that names neither the side of a trade nor its currency', () => {
    const initial = { columnMapping: { quantity: 'Units', ticker: 'Paper', totalAmount: 'Amount', transactionDate: 'Day' } }
    const columns = { phase: 'columns' as const, canAskAi: false, columns: ['Day', 'Paper', 'Units', 'Amount', 'Note'] }
    const saveName = 'Save mapping'
    type View = Awaited<ReturnType<typeof renderScreen>>['view']
    const choose = async (view: View, row: RegExp, option: string) => {
      await fireEvent.press(view.getByRole('button', { name: row }))
      await fireEvent.press(view.getByRole('radio', { name: option }))
    }

    it('asks for the direction beside its field, then saves the sign of the total and one currency', async () => {
      const { props, view } = await renderScreen({ ...columns, initial })
      const missing = 'Map a transaction type or choose a direction rule.'
      expect(view.queryByText(missing)).toBeNull()

      await choose(view, /^Currency, /, 'Use EUR for all rows')
      expect(view.getByText(missing)).toBeOnTheScreen()
      expect(view.getByRole('button', { name: saveName })).toBeDisabled()

      await choose(view, /^Transaction type, /, 'Derive from signed amount')
      expect(view.queryByText(missing)).toBeNull()
      expect(view.getByRole('button', { name: 'Transaction type, Derive from signed amount' })).toBeOnTheScreen()
      await fireEvent.press(view.getByRole('button', { name: saveName }))
      expect(props.onSubmitColumns).toHaveBeenCalledWith({ ...initial, derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'EUR' } })
    })

    it('saves a file of only buys', async () => {
      const { props, view } = await renderScreen({ ...columns, initial: { ...initial, fixedValues: { currency: 'USD' } } })
      await choose(view, /^Transaction type, /, 'Use BUY for all rows')
      await fireEvent.press(view.getByRole('button', { name: saveName }))
      expect(props.onSubmitColumns).toHaveBeenCalledWith({ ...initial, fixedValues: { currency: 'USD', transactionType: 'BUY' } })
    })

    it('starts from a suggested rule, and a column picked instead replaces it', async () => {
      const { props, view } = await renderScreen({ ...columns, initial: { ...initial, derivedValues: { transactionType: 'quantitySign' }, fixedValues: { currency: 'USD' } } })
      expect(view.getByRole('button', { name: 'Currency, Use USD for all rows' })).toBeOnTheScreen()
      await choose(view, /^Transaction type, Derive from signed quantity/, 'Note')
      await fireEvent.press(view.getByRole('button', { name: saveName }))
      expect(props.onSubmitColumns).toHaveBeenCalledWith({ columnMapping: { ...initial.columnMapping, transactionType: 'Note' }, fixedValues: { currency: 'USD' } })
    })

    it('clears the sign of a column that is unmapped and stops offering it', async () => {
      const { view } = await renderScreen({ ...columns, initial: { ...initial, derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'USD' } } })
      await choose(view, /^Total amount, /, 'Not mapped')
      await choose(view, /^Unit price, /, 'Amount')
      expect(view.getByRole('button', { name: saveName })).toBeDisabled()
      await fireEvent.press(view.getByRole('button', { name: 'Transaction type, Not mapped' }))
      expect(view.queryByRole('radio', { name: 'Derive from signed amount' })).toBeNull()
      expect(view.getByRole('radio', { name: 'Derive from signed quantity' })).toBeOnTheScreen()
    })

    it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('names every choice and the missing direction in %s', async (locale) => {
      const { i18n, view } = await renderScreen({ ...columns, initial: { ...initial, fixedValues: { currency: 'USD' } } }, {}, locale)
      for (const key of ['direction-missing', 'directions.quantitySign', 'directions.totalAmountSign', 'directions.allBuys', 'directions.allSales', 'fixed-currency'])
        expect(i18n.exists(`portfolioImport.${key}`, { fallbackLng: [], lng: locale })).toBe(true)
      expect(view.getByText(i18n.t('portfolioImport.direction-missing'))).toBeOnTheScreen()
    })
  })

  it('shows a progress indicator for the confirming phase', async () => {
    const { view } = await renderScreen({ phase: 'confirming', preview: readyPreview })
    expect(view.getByRole('progressbar')).toHaveTextContent('Importing transactions…')
  })

  it('shows the row-status summary and lets a ready import be confirmed', async () => {
    const onConfirm = jest.fn()
    const { view } = await renderScreen({ phase: 'review', preview: readyPreview }, { onConfirm })
    expect(view.getByLabelText('Ready to import: 3')).toBeOnTheScreen()
    expect(view.getByLabelText('Already imported: 1')).toBeOnTheScreen()
    expect(view.getByLabelText('Could not be read: 1')).toBeOnTheScreen()
    const confirmButton = view.getByRole('button', { name: 'Import transactions' })
    expect(confirmButton).not.toBeDisabled()
    await fireEvent.press(confirmButton)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  describe('a count beside a long label', () => {
    const window = Dimensions.get('window')
    afterEach(() => { Dimensions.set({ window } as never) })
    const style = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>
    const preview = {
      ...readyPreview,
      summary: { ...readyPreview.summary, readyRows: 120, skippedRowReasons: [{ reason: 'fee', rows: 117 }] },
    }

    it.each(['fr', 'de'])('goes under it with the largest text, in %s (#2730)', async (locale) => {
      Dimensions.set({ window: { ...window, fontScale: 3.571 } } as never)
      const { view, i18n } = await renderScreen({ phase: 'review', preview }, {}, locale)
      for (const [label, count] of [[i18n.t('portfolioImport.readyRows'), 120], [i18n.t('portfolioImport.notTrades.fee'), 117]] as const) {
        expect(style(view.getByLabelText(`${label}: ${count}`))).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
        expect(style(view.getByText(label))).toMatchObject({ flexShrink: 1 })
        expect(style(view.getByText(String(count)))).toMatchObject({ marginLeft: 'auto', maxWidth: '100%' })
      }
    })

    it('stays beside it at the normal size, where the label gives way', async () => {
      Dimensions.set({ window: { ...window, fontScale: 1 } } as never)
      const { view } = await renderScreen({ phase: 'review', preview })
      expect(style(view.getByLabelText('Ready to import: 120')).flexWrap).toBeUndefined()
      expect(style(view.getByText('Ready to import'))).toMatchObject({ flexGrow: 1, flexShrink: 1, width: 0 })
      expect(style(view.getByText('120'))).toMatchObject({ flexShrink: 0 })
    })

    it('is laid out anew when the text size changes with the page open', async () => {
      Dimensions.set({ window: { ...window, fontScale: 3.571 } } as never)
      const { view } = await renderScreen({ phase: 'review', preview })
      expect(style(view.getByText('Ready to import')).width).toBeGreaterThan(0)
      await act(async () => { Dimensions.set({ window: { ...window, fontScale: 1 } } as never) })
      // React Native would keep a `flexBasis` the label had, and leave no room for the count.
      expect(style(view.getByText('Ready to import'))).toMatchObject({ width: 0 })
      expect(style(view.getByText('Ready to import')).flexBasis).toBeUndefined()
      expect(style(view.getByText('120'))).toMatchObject({ flexShrink: 0 })
    })
  })

  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('shows the buys, the sales and what a remembered layout settled, before the import, in %s', async (locale) => {
    const preview = portfolioImportPreviewResponseSchema.parse({
      ...readyPreview,
      columnMapping: { confirmed: { columnMapping: { quantity: 'Units' }, derivedValues: { transactionType: 'quantitySign' }, fixedValues: { currency: 'USD' } } },
      summary: { ...readyPreview.summary, readyTrades: { buys: 2, dividends: 0, sales: 1 } },
    })
    const { i18n, view } = await renderScreen({ phase: 'review', preview }, {}, locale)
    const label = (key: string) => i18n.t(`portfolioImport.${key}`)
    expect(view.getByLabelText(`${label('readyTrades.buys')}: 2`)).toBeOnTheScreen()
    expect(view.getByLabelText(`${label('readyTrades.sales')}: 1`)).toBeOnTheScreen()
    expect(view.queryByText(label('readyTrades.dividends'))).toBeNull()
    expect(view.getByLabelText(`${label('columns.transactionType')}: ${label('directions.quantitySign')}`)).toBeOnTheScreen()
    expect(view.getByLabelText(`${label('columns.currency')}: ${i18n.t('portfolioImport.fixed-currency', { currency: 'USD' })}`)).toBeOnTheScreen()
  })

  it('counts a dividend on its own, and nothing for an API without the counts', async () => {
    const withDividend = { ...readyPreview, summary: { ...readyPreview.summary, readyTrades: { buys: 1, dividends: 1, sales: 1 } } }
    expect((await renderScreen({ phase: 'review', preview: withDividend })).view.getByLabelText('Dividends: 1')).toBeOnTheScreen()
    const older = await renderScreen({ phase: 'review', preview: { ...readyPreview, columnMapping: { confirmed: { columnMapping: { transactionType: 'Side' } } } } })
    expect(older.view.queryByText('Buys')).toBeNull()
    expect(older.view.queryByText('Transaction type')).toBeNull()
  })

  it('disables confirm and explains why when rows need asset review but no structured groups are available', async () => {
    const preview = { ...readyPreview, summary: { ...readyPreview.summary, canConfirm: false, needsAssetReviewRows: 2 } }
    const { view } = await renderScreen({ phase: 'review', preview })
    expect(view.getByRole('button', { name: 'Import transactions' })).toBeDisabled()
    expect(view.getByRole('alert')).toHaveTextContent(/manual matching/i)
  })

  it('disables confirm and explains why when nothing is importable', async () => {
    const preview = { ...readyPreview, summary: { ...readyPreview.summary, canConfirm: false, readyRows: 0, needsAssetReviewRows: 0 } }
    const { view } = await renderScreen({ phase: 'review', preview })
    expect(view.getByRole('alert')).toHaveTextContent(/no rows could be imported/i)
  })

  it('shows a success message with the imported count', async () => {
    const preview = { ...readyPreview, summary: { ...readyPreview.summary, importedRows: 3 } }
    const { view } = await renderScreen({ phase: 'succeeded', preview })
    expect(view.getByText('3 transactions imported.')).toBeOnTheScreen()
  })

  it('offers to match the columns again when a verified email is what AI needs, or to start over', async () => {
    const { props, view } = await renderScreen({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'email_verification_required' })
    expect(view.getByText(/could not automatically match/i)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Try matching again' }))
    expect(props.onRetryMatch).toHaveBeenCalledTimes(1)
    expect(props.onReset).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Start over' }))
    expect(props.onReset).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['upload-failed', /could not upload the file/i],
    ['unmapped-columns', /could not automatically match/i],
    ['reader-busy', /try again later/i],
    ['processing-failed', /could not process this file/i],
    ['general', /could not complete the import/i],
  ] as const)('surfaces the %s failure with a try-again action', async (reason, matcher) => {
    const onReset = jest.fn()
    const { view } = await renderScreen({ phase: 'failed', reason }, { onReset })
    expect(view.getByRole('alert')).toHaveTextContent(matcher)
    await fireEvent.press(view.getByRole('button', { name: 'Try again' }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it.each(['en', 'pt-PT', 'es', 'it', 'fr', 'de'])('announces a failed match and offers another try on the same file in %s', async (locale) => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const { props, view, i18n } = await renderScreen({ phase: 'failed', reason: 'unmapped-columns', matchProblem: 'match_failed', matchRetried: true }, {}, locale)

    expect(view.getByRole('alert')).toHaveTextContent(i18n.t('columnMatch.failed'))
    expect(announce).toHaveBeenCalledWith(i18n.t('columnMatch.failed'))
    await fireEvent.press(view.getByRole('button', { name: i18n.t('columnMatch.verifyEmail.retry') }))
    expect(props.onRetryMatch).toHaveBeenCalledTimes(1)
    expect(props.onReset).not.toHaveBeenCalled()
    announce.mockRestore()
  })

  it('shows the reason supplied by the import instead of asking for a different file', async () => {
    const failureReason = 'This line could not be saved'
    const { view } = await renderScreen({ failureReason, phase: 'failed', reason: 'processing-failed' })
    expect(view.getByRole('alert')).toHaveTextContent(failureReason)
  })

  it('disables navigation while an import is in flight', async () => {
    const { view } = await renderScreen({ phase: 'uploading' })
    expect(view.getByRole('button', { name: 'Back to portfolio' })).toBeDisabled()
  })

  it('reviews every open group: recommended listing pre-selected, ticker search, holding, then one batch', async () => {
    const onResolveAssetGroups = jest.fn()
    const { view } = await renderScreen({ phase: 'review', preview: reviewPreview }, { onResolveAssetGroups, existingAssets: holdings })

    expect(view.getByRole('button', { name: 'Import transactions' })).toBeDisabled()
    expect(view.getByText('Example Fund')).toBeOnTheScreen()
    expect(view.getByText('EXF · NL0000000001 · XAMS · EUR')).toBeOnTheScreen()
    expect(view.getByText('ZZZQ')).toBeOnTheScreen()
    expect(view.getByText('Provider Down Corp')).toBeOnTheScreen()
    expect(view.queryByText('Apple')).toBeNull()
    expect(view.getByLabelText('Mapped to EXF.AS')).toBeOnTheScreen()
    expect(view.getByText('1 of 3 resolved')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Confirm asset mappings' })).toBeDisabled()

    await fireEvent.press(view.getAllByRole('button', { name: 'Search for a ticker' })[0]!)
    await fireEvent.press(view.getByRole('button', { name: 'Choose a holding in this portfolio' }))
    await fireEvent.press(view.getByRole('radio', { name: 'AAPL' }))

    const submit = view.getByRole('button', { name: 'Confirm asset mappings' })
    expect(submit).not.toBeDisabled()
    await fireEvent.press(submit)
    expect(onResolveAssetGroups).toHaveBeenCalledWith([
      { action: 'use_candidate', candidateId: 1, groupId: 1 },
      { action: 'use_external_symbol', groupId: 2, symbol: 'XYZ' },
      { action: 'use_existing_asset', financialAssetId: 1, groupId: 3 },
    ])
  })

  it('lets a pre-selected group be changed to another listing or skipped', async () => {
    const onResolveAssetGroups = jest.fn()
    const preview = { ...reviewPreview, assetGroups: reviewPreview.assetGroups.filter((group) => group.id === 1) }
    const { view } = await renderScreen({ phase: 'review', preview }, { onResolveAssetGroups })

    await fireEvent.press(view.getByRole('button', { name: 'Change' }))
    // The listing without a symbol cannot be chosen, so it is not offered.
    expect(view.getByRole('button', { name: 'EXF.AS · Example Fund · AS' })).toBeOnTheScreen()
    expect(view.queryByText(/Nameless listing/)).toBeNull()
    expect(view.queryByRole('button', { name: 'Choose a holding in this portfolio' })).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'EXF.DE · Example Fund · XETRA' }))
    expect(view.getByLabelText('Mapped to EXF.DE')).toBeOnTheScreen()

    await fireEvent.press(view.getByRole('button', { name: 'Change' }))
    await fireEvent.press(view.getByRole('button', { name: 'Skip this group' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm asset mappings' }))
    expect(onResolveAssetGroups).toHaveBeenCalledWith([{ action: 'skip_group', groupId: 1 }])
  })

  describe('a listing confirmed on a server without market data', () => {
    const airbus = { currency: 'EUR', exchange: 'XPAR', financialAssetId: 7, isin: 'NL0000235190', name: 'Airbus SE', symbol: 'AIR.PA', type: 'Stock' }
    const renderGroup = async (identity: { currency?: string; isin?: string }) => {
      const group = { ...reviewPreview.assetGroups.find(({ id }) => id === 2)!, identity: { brokerAssetName: 'Airbus', ...identity } }
      const onResolveAssetGroups = jest.fn()
      const { view } = await renderScreen({ phase: 'review', preview: { ...reviewPreview, assetGroups: [group] } }, { onResolveAssetGroups })
      await fireEvent.press(view.getByRole('button', { name: 'Search for a ticker' }))
      return { onResolveAssetGroups, view }
    }
    beforeEach(() => { mockListing = airbus })
    afterEach(() => { mockListing = { symbol: 'XYZ' } })

    it('shows its name, exchange and currency, and is sent as the asset that was shown', async () => {
      const { onResolveAssetGroups, view } = await renderGroup({ currency: 'EUR', isin: 'NL0000235190' })
      expect(view.getByText('Airbus SE · XPAR · EUR')).toBeOnTheScreen()
      expect(view.queryByText(/trades in/)).toBeNull()
      await fireEvent.press(view.getByRole('button', { name: 'Confirm asset mappings' }))
      expect(onResolveAssetGroups).toHaveBeenCalledWith([{ action: 'use_external_symbol', confirmedAssetId: 7, groupId: 2, symbol: 'AIR.PA' }])
    })

    it('warns when it trades in another currency than the file uses', async () => {
      const { view } = await renderGroup({ currency: 'USD' })
      expect(view.getByText("AIR.PA trades in EUR and the file says USD. That can be right, because some brokers settle in another currency. Check that it's the listing you bought.")).toBeOnTheScreen()
      expect(view.getByRole('button', { name: 'Confirm asset mappings' })).not.toBeDisabled()
    })

    it('takes pence and pounds as one currency', async () => {
      mockListing = { ...airbus, currency: 'GBX', symbol: 'EXF.L' }
      const { view } = await renderGroup({ currency: 'GBP' })
      expect(view.getByText('Airbus SE · XPAR · GBX')).toBeOnTheScreen()
      expect(view.queryByText(/trades in/)).toBeNull()
    })

    it('is refused when the file has another ISIN', async () => {
      const { view } = await renderGroup({ isin: 'US0003611052' })
      expect(view.getByText('AIR.PA has the ISIN NL0000235190, but the file says US0003611052. Choose another ticker.')).toBeOnTheScreen()
      expect(view.queryByLabelText('Mapped to AIR.PA')).toBeNull()
      expect(view.getByRole('button', { name: 'Confirm asset mappings' })).toBeDisabled()
    })
  })

  it('does not ask again about groups the server matched, selected or skipped', async () => {
    const resolved = portfolioImportPreviewResponseSchema.parse(previewAfterAssetMappings)
    const preview = { ...resolved, assetGroups: resolved.assetGroups.filter((group) => group.id !== 1), summary: { ...resolved.summary, canConfirm: true } }
    const { view } = await renderScreen({ phase: 'review', preview })
    expect(view.queryByRole('button', { name: 'Confirm asset mappings' })).toBeNull()
    expect(view.getByRole('button', { name: 'Import transactions' })).not.toBeDisabled()
  })

  it('lists each row that failed in a partial import with its reason', async () => {
    const preview = {
      ...readyPreview,
      rows: { ...readyPreview.rows, failed: [
        { failureReason: 'Insufficient quantity to sell', id: 707, raw: { Symbol: 'AMD' }, rowNumber: 7, status: 'failed' as const },
        { id: 708, raw: { Symbol: 'X' }, rowNumber: 9, status: 'failed' as const },
      ] },
      status: 'partial' as const,
      summary: { ...readyPreview.summary, failedRows: 2, importedRows: 2 },
    }
    const { view } = await renderScreen({ phase: 'succeeded', preview })
    expect(view.getByText(/Some rows could not be imported/)).toBeOnTheScreen()
    expect(view.getByLabelText('Row 7: Insufficient quantity to sell')).toBeOnTheScreen()
    expect(view.getByLabelText('Row 9: No reason was recorded.')).toBeOnTheScreen()
  })

  it('says which kinds of row were left out as not trades, and how many', async () => {
    const preview = portfolioImportPreviewResponseSchema.parse({
      ...readyPreview,
      summary: { ...readyPreview.summary, skippedRowReasons: [{ reason: 'cash_movement', rows: 612 }, { reason: 'fee', rows: 3 }, { reason: 'future_kind', rows: 1 }], skippedRows: 616 },
    })
    const { view } = await renderScreen({ phase: 'review', preview })
    expect(view.getByText('Rows that are not trades')).toBeOnTheScreen()
    expect(view.getByLabelText('Money paid in or out: 612')).toBeOnTheScreen()
    expect(view.getByLabelText('Fees and fee refunds: 3')).toBeOnTheScreen()
    expect(view.queryByText(/future_kind/)).not.toBeOnTheScreen()
  })

  it('shows no not-trades card when nothing was left out', async () => {
    const { view } = await renderScreen({ phase: 'review', preview: readyPreview })
    expect(view.queryByText('Rows that are not trades')).not.toBeOnTheScreen()
  })

  it('shows no failed-rows list when the API predates the bucket', async () => {
    const { view } = await renderScreen({ phase: 'succeeded', preview: { ...readyPreview, status: 'succeeded' as const, summary: { ...readyPreview.summary, importedRows: 3 } } })
    expect(view.queryByTestId('portfolio-import-failed-row')).not.toBeOnTheScreen()
  })
})
