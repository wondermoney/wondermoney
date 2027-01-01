import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

import { confirmColumnMapping, createSession, previewNeedsColumnMapping, previewWithAssetGroups, triggerParse } from './portfolio-import-api-payloads'
import { portfolioImportPreviewResponseSchema, type PortfolioImportPreviewDto } from './portfolio-import-contract'
import { PortfolioImportScreen } from './portfolio-import-screen'
import { usePortfolioImport } from './use-portfolio-import'

// The import as the person sees it, with only the requests answered here: what was chosen has to be
// on the page again after a save that failed.

const mockRead = jest.fn()
const mockWrite = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 9, apiClient: { read: (...args: unknown[]) => mockRead(...args), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: jest.fn() }
  return { useProductRuntime: () => value }
})
jest.mock('./portfolio-import-upload', () => ({ uploadPortfolioImportFile: async () => undefined }))
jest.mock('./portfolio-ticker-search-field', () => ({ PortfolioTickerSearchField: () => null }))
jest.mock('@/lib/rating/rating-record', () => ({ rememberImportedData: jest.fn() }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
jest.mock('@/lib/server/use-instance', () => ({ useSupportEmail: () => null }))

const unsent = () => new ApiError('network', undefined, { writeDispatchState: 'pre-dispatch' })
const unanswered = () => new ApiError('network')

const reviewed = portfolioImportPreviewResponseSchema.parse(previewWithAssetGroups)
const ready: PortfolioImportPreviewDto = { ...reviewed, assetGroups: [], status: 'ready_to_import', summary: { ...reviewed.summary, canConfirm: true, needsAssetReviewRows: 0 } }

/** Answers by the end of the path, in order; the last answer stays. */
const answers: Record<string, unknown[]> = {}
const answerWith = (next: Record<string, unknown[]>) => { Object.assign(answers, next) }
const answer = async ({ path }: { path: string }) => {
  const key = Object.keys(answers).find((end) => path.endsWith(end))
  const queue = key ? answers[key]! : []
  const value = queue.length > 1 ? queue.shift() : queue[0]
  if (value === undefined) throw new Error(`No answer for ${path}`)
  if (value instanceof Error) throw value
  return value
}
const sent = (end: string) => mockWrite.mock.calls.filter(([endpoint]) => endpoint.path.endsWith(end)).map(([, request]) => request.body)

function Import() {
  const { start, confirm, reset, retryPreview, retryMatch, submitColumns, ...current } = usePortfolioImport(7, { wait: async () => undefined })
  return (
    <PortfolioImportScreen
      {...current}
      onPickFile={() => start({ uri: 'file:///picked.csv', name: 'picked.csv' })}
      onConfirm={confirm} onReset={reset} onRetryPreview={retryPreview} onRetryMatch={retryMatch} onSubmitColumns={submitColumns}
      onResolveAssetGroups={current.resolveAssetGroups}
      onBack={jest.fn()} palette={themeTokens.colors.light}
    />
  )
}

async function openImport() {
  const i18n = await initMobileI18n('en')
  const view = await render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}><Import /></I18nextProvider></QueryClientProvider>)
  const press = (name: string | RegExp) => fireEvent.press(view.getByRole('button', { name }))
  await press('Choose CSV file')
  return { view, press }
}

const CHECK_CONNECTION = 'Check your connection and try again.'
const SKIPPED = /^Skipped/

beforeEach(() => {
  mockRead.mockReset().mockImplementation(answer)
  mockWrite.mockReset().mockImplementation(answer)
  jest.mocked(captureAnalyticsEvent).mockReset()
  for (const key of Object.keys(answers)) delete answers[key]
  answerWith({ '/portfolio/7/import-sessions': [createSession], '/parse': [triggerParse] })
})

describe('assets matched by hand', () => {
  const skipAll = async ({ view }: Awaited<ReturnType<typeof openImport>>) => {
    const open = () => view.queryAllByRole('button', { name: 'Skip this group' })
    while (open().length > 0) await fireEvent.press(open()[0]!)
  }

  it('stay chosen after a save that never left the phone, and are sent when it is tried again', async () => {
    answerWith({ '?limit=25': [reviewed, ready], '/asset-mappings': [unsent(), unsent(), { importSessionId: 1, status: 'ready_to_import' }] })
    const page = await openImport()
    const { view, press } = page
    await waitFor(() => expect(view.getByText('1 of 3 resolved')).toBeOnTheScreen())
    await skipAll(page)

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await press('Confirm asset mappings')
      await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION))
      expect(view.getByText('3 of 3 resolved')).toBeOnTheScreen()
      expect(view.getAllByLabelText(SKIPPED)).toHaveLength(2)
      expect(view.getByLabelText('Mapped to EXF.AS')).toBeOnTheScreen()
    }

    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
    expect(view.queryByRole('alert')).toBeNull()
    const bodies = sent('/asset-mappings')
    expect(bodies).toHaveLength(3)
    expect(bodies[2]).toEqual(bodies[0])
    expect(sent('/portfolio/7/import-sessions')).toHaveLength(1)
  })

  // More than the 100 the API takes at once, each with a recommended listing.
  const candidates = reviewed.assetGroups[0]!.candidates
  const groups = Array.from({ length: 103 }, (_, index) => ({
    ...reviewed.assetGroups[0]!, id: index + 1, identity: { brokerAssetName: `Fund ${index + 1}` }, candidates, recommendedCandidateId: 1,
  }))
  const many = { ...reviewed, assetGroups: groups, summary: { ...reviewed.summary, needsAssetReviewRows: 103 } }
  const rest = { ...many, assetGroups: groups.map((group) => group.id <= 100 ? { ...group, status: 'selected' } : group), summary: { ...many.summary, needsAssetReviewRows: 3 } }
  const skipLast = async ({ view }: Awaited<ReturnType<typeof openImport>>) => {
    await waitFor(() => expect(view.getByText('103 of 103 resolved')).toBeOnTheScreen())
    await fireEvent.press(view.getAllByRole('button', { name: 'Change' }).at(-1)!)
    await fireEvent.press(view.getByRole('button', { name: 'Skip this group' }))
  }

  it('show only what is left when a part was saved, with its choices', async () => {
    answerWith({ '?limit=25': [many, rest, ready], '/asset-mappings': [{ importSessionId: 1, status: 'needs_asset_review' }, unsent(), { importSessionId: 1, status: 'ready_to_import' }] })
    const page = await openImport()
    const { view, press } = page
    await skipLast(page)
    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByText('3 of 3 resolved')).toBeOnTheScreen())
    expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION)
    expect(view.queryByText('Fund 100')).toBeNull()
    expect(view.getByText('Fund 101')).toBeOnTheScreen()
    expect(view.getAllByLabelText(SKIPPED)).toHaveLength(1)

    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
    expect(sent('/asset-mappings')[2].decisions).toEqual([
      { action: 'use_candidate', candidateId: 1, groupId: 101 }, { action: 'use_candidate', candidateId: 1, groupId: 102 }, { action: 'skip_group', groupId: 103 },
    ])
  })

  it('stay chosen, all of them, when what was saved cannot be read either', async () => {
    answerWith({ '?limit=25': [many, unanswered()], '/asset-mappings': [{ importSessionId: 1, status: 'needs_asset_review' }, unsent()] })
    const page = await openImport()
    const { view, press } = page
    await skipLast(page)
    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION))
    expect(view.getByText('103 of 103 resolved')).toBeOnTheScreen()
    expect(view.getAllByLabelText(SKIPPED)).toHaveLength(1)
  })

  it.each([
    ['refuses the person', new ApiError('household-read-only', 403)],
    ['no longer has the import', new ApiError('http', 404)],
  ])('go when a part was saved and the server %s', async (_case, refusal) => {
    answerWith({ '?limit=25': [many, refusal], '/asset-mappings': [{ importSessionId: 1, status: 'needs_asset_review' }, unsent()] })
    const page = await openImport()
    await skipLast(page)
    await page.press('Confirm asset mappings')
    await waitFor(() => expect(page.view.getByRole('button', { name: 'Try again' })).toBeOnTheScreen())
    expect(page.view.queryByRole('button', { name: 'Confirm asset mappings' })).toBeNull()
  })

  it('are checked with the server when all were saved and the preview cannot be read', async () => {
    answerWith({ '?limit=25': [reviewed, unanswered(), ready], '/asset-mappings': [{ importSessionId: 1, status: 'ready_to_import' }] })
    const page = await openImport()
    const { view, press } = page
    await waitFor(() => expect(view.getByText('1 of 3 resolved')).toBeOnTheScreen())
    await skipAll(page)
    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByRole('button', { name: 'Check preview again' })).toBeOnTheScreen())

    await press('Check preview again')
    await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
    expect(sent('/asset-mappings')).toHaveLength(1)
    expect(sent('/portfolio/7/import-sessions')).toHaveLength(1)
  })

  it('go when all were saved and the server no longer has the import', async () => {
    answerWith({ '?limit=25': [reviewed, new ApiError('http', 404)], '/asset-mappings': [{ importSessionId: 1, status: 'ready_to_import' }] })
    const page = await openImport()
    await waitFor(() => expect(page.view.getByText('1 of 3 resolved')).toBeOnTheScreen())
    await skipAll(page)
    await page.press('Confirm asset mappings')
    await waitFor(() => expect(page.view.getByRole('button', { name: 'Try again' })).toBeOnTheScreen())
    expect(page.view.queryByRole('button', { name: 'Check preview again' })).toBeNull()
  })

  it.each([
    ['arrived', ready, 1],
    ['did not arrive', reviewed, 2],
  ])('are checked with the server after a save without an answer that %s', async (_case, found, saves) => {
    answerWith({ '?limit=25': [reviewed, found, ready], '/asset-mappings': [unanswered(), { importSessionId: 1, status: 'ready_to_import' }] })
    const page = await openImport()
    const { view, press } = page
    await waitFor(() => expect(view.getByText('1 of 3 resolved')).toBeOnTheScreen())
    await skipAll(page)
    await press('Confirm asset mappings')
    await waitFor(() => expect(view.getByRole('button', { name: 'Check preview again' })).toBeOnTheScreen())
    expect(view.queryByRole('button', { name: 'Confirm asset mappings' })).toBeNull()

    await press('Check preview again')
    if (saves === 2) {
      await waitFor(() => expect(view.getByText('1 of 3 resolved')).toBeOnTheScreen())
      await skipAll(page)
      await press('Confirm asset mappings')
    }
    await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
    expect(sent('/asset-mappings')).toHaveLength(saves)
    expect(sent('/portfolio/7/import-sessions')).toHaveLength(1)
    expect(sent('/confirm')).toHaveLength(0)
  })

  it('go when the server refuses the save', async () => {
    answerWith({ '?limit=25': [reviewed], '/asset-mappings': [new ApiError('http', 409)] })
    const page = await openImport()
    await waitFor(() => expect(page.view.getByText('1 of 3 resolved')).toBeOnTheScreen())
    await skipAll(page)
    await page.press('Confirm asset mappings')
    await waitFor(() => expect(page.view.getByRole('button', { name: 'Try again' })).toBeOnTheScreen())
    expect(page.view.queryByRole('button', { name: 'Check preview again' })).toBeNull()
  })
})

describe('columns matched by hand', () => {
  const columnMapping = { transactionDate: 'Day', quantity: 'Units', totalAmount: 'Amount', ticker: 'Paper' }
  const suggestion = { columns: ['Day', 'Units', 'Amount', 'Paper', 'Note'], mappingSource: 'llm', columnMapping: { columnMapping, transformations: { decimalSeparator: ',' } } }
  const choose = async ({ view, press }: Awaited<ReturnType<typeof openImport>>, row: RegExp, option: string) => {
    await press(row)
    await fireEvent.press(view.getByRole('radio', { name: option }))
  }
  const matchByHand = async (save: unknown[], preview: unknown[] = [ready]) => {
    answerWith({ '?limit=25': [{ ...previewNeedsColumnMapping, aiMappingAvailable: false }, ...preview], '/column-mapping/suggest': [suggestion], '/column-mapping': save })
    const page = await openImport()
    await waitFor(() => expect(page.view.getByRole('button', { name: 'Save mapping' })).toBeOnTheScreen())
    await choose(page, /^Currency, /, 'Use USD for all rows')
    await choose(page, /^Transaction type, /, 'Derive from signed amount')
    await page.press('Save mapping')
    return page
  }

  it('stay chosen after a save that never left the phone, and are sent when it is tried again', async () => {
    const { view, press } = await matchByHand([unsent(), confirmColumnMapping])
    await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION))
    expect(view.getByRole('button', { name: 'Currency, Use USD for all rows' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Transaction type, Derive from signed amount' })).toBeOnTheScreen()

    await press('Save mapping')
    await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
    const bodies = sent('/column-mapping')
    expect(bodies[0]).toEqual({ columnMapping, derivedValues: { transactionType: 'totalAmountSign' }, fixedValues: { currency: 'USD' }, transformations: { decimalSeparator: ',' } })
    expect(bodies).toEqual([bodies[0], bodies[0]])
    expect(sent('/column-mapping/suggest')).toHaveLength(1)
  })

  it.each([
    ['that may have arrived', [unanswered()], [ready]],
    ['that arrived, when the preview cannot be read', [confirmColumnMapping], [unanswered()]],
  ])('are checked with the server after a save %s', async (_case, save, preview) => {
    const { view } = await matchByHand(save, preview)
    await waitFor(() => expect(view.getByRole('button', { name: 'Check preview again' })).toBeOnTheScreen())
    expect(view.queryByRole('button', { name: 'Save mapping' })).toBeNull()
  })

  it('leave nothing chosen when they are cleared and the AI cannot be asked', async () => {
    answerWith({
      '?limit=25': [{ ...previewNeedsColumnMapping, aiMappingAvailable: true }],
      '/column-mapping/suggest': [{ columns: suggestion.columns, mappingSource: 'disabled' }, unsent()],
      '/column-mapping': [unsent()],
    })
    const page = await openImport()
    const { view, press } = page
    await waitFor(() => expect(view.getByRole('button', { name: 'Save mapping' })).toBeDisabled())
    const chosen = [[/^Transaction date, /, 'Day'], [/^Quantity, /, 'Units'], [/^Total amount, /, 'Amount'], [/^Ticker, /, 'Paper'], [/^Currency, /, 'Use USD for all rows'], [/^Transaction type, /, 'Use BUY for all rows']] as const
    for (const [row, option] of chosen) await choose(page, row, option)
    await press('Save mapping')
    await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION))
    for (const [row] of chosen) await choose(page, row, 'Not mapped')
    await press('Match with AI')
    await waitFor(() => expect(view.queryByText(CHECK_CONNECTION)).toBeNull())
    await waitFor(() => expect(view.getByRole('button', { name: 'Save mapping' })).toBeDisabled())
  })
})

it('counts one review for an import whose first confirm never left the phone', async () => {
  answerWith({ '?limit=25': [ready, { ...ready, status: 'succeeded' }], '/confirm': [unsent(), { correlationId: 'c', importSessionId: 1, status: 'importing' }] })
  const { view, press } = await openImport()
  await waitFor(() => expect(view.getByRole('button', { name: 'Import transactions' })).toBeEnabled())
  await press('Import transactions')
  await waitFor(() => expect(view.getByRole('alert')).toHaveTextContent(CHECK_CONNECTION))
  await press('Import transactions')
  await waitFor(() => expect(view.getByRole('button', { name: 'Done' })).toBeOnTheScreen())
  expect(jest.mocked(captureAnalyticsEvent).mock.calls.map(([event]) => event).filter((event) => event === 'import_reviewed')).toHaveLength(1)
})
