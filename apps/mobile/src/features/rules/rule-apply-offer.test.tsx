import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { RuleApplyOffer, RuleApplySheet } from './rule-apply-offer'
import { ruleSchema } from './rules-contract'

const mockWrite = jest.fn()
const mockRead = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 4, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const rule = ruleSchema.parse({
  ruleKey: 4,
  name: 'Netflix',
  active: true,
  match: 'all',
  stopProcessing: false,
  conditions: [{ field: 'description', operator: 'contains', source: 'cleaned', value: 'NETFLIX' }],
  actions: [{ type: 'set_category', categoryId: 9 }],
  position: 0,
  ownerAppuserKey: 2,
})

const renderOffer = async (onClose = jest.fn(), sheet = <RuleApplyOffer onClose={onClose} rule={rule} />) => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false, gcTime: 0 } } })
  const view = await render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        {sheet}
      </I18nextProvider>
    </QueryClientProvider>,
  )
  return { view, onClose, client }
}

describe('RuleApplyOffer', () => {
  beforeEach(() => jest.clearAllMocks())

  it('counts what would change, applies on confirm, and reports how many changed', async () => {
    mockWrite.mockImplementation(async (_endpoint: { path: string }, options: { body: { dryRun: boolean } }) => (
      options.body.dryRun ? { changeCount: 3 } : { operationId: 'rule.apply:1' }
    ))
    mockRead.mockResolvedValue({ status: 'succeeded', progress: { changed: 3, processed: 10, total: 10 } })
    const { view, client } = await renderOffer()
    const invalidate = jest.spyOn(client, 'invalidateQueries')

    await waitFor(() => expect(view.getByText('3 existing transactions would change.')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Apply to 3 transactions' }))

    await waitFor(() => expect(view.getByText('Done: 3 transactions changed')).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/rule/4/apply' }), expect.objectContaining({ body: { dryRun: false } }))
    expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/operations/rule.apply%3A1' }))
    expect(invalidate).toHaveBeenCalledWith({ predicate: expect.any(Function) })
  })

  it('stays out of the way when no existing transaction would change', async () => {
    mockWrite.mockResolvedValue({ changeCount: 0 })
    const { view, onClose } = await renderOffer()

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(view.queryByText('Apply to 0 transactions')).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Not now' })).not.toBeOnTheScreen()
  })

  it('applies every active rule only after the person confirms the count', async () => {
    mockWrite.mockImplementation(async (_endpoint: { path: string }, options: { body: { dryRun: boolean } }) => (
      options.body.dryRun ? { changeCount: 2 } : { operationId: 'rule.apply:1' }
    ))
    mockRead.mockResolvedValue({ status: 'running', progress: { changed: 1, processed: 1500, total: 3000 } })
    const onClose = jest.fn()
    const { view, client } = await renderOffer(onClose, <RuleApplySheet onClose={onClose} target="all" />)
    const invalidate = jest.spyOn(client, 'invalidateQueries')

    expect(view.getByText('Apply all rules to existing transactions?')).toBeOnTheScreen()
    expect(await view.findByText('2 existing transactions would change.')).toBeOnTheScreen()
    expect(view.getByText(/^Active rules run from top to bottom/)).toBeOnTheScreen()
    expect(mockWrite.mock.calls.map(([endpoint, options]) => [endpoint.path, options.body])).toEqual([['/v1/rule/apply-all', { dryRun: true }]])

    await fireEvent.press(view.getByRole('button', { name: 'Apply to 2 transactions' }))
    expect(await view.findByText('1,500 of 3,000 transactions checked')).toBeOnTheScreen()
    expect(mockWrite).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/v1/rule/apply-all' }), expect.objectContaining({ body: { dryRun: false } }))
    // Closing leaves the run going, and shows what it changed so far.
    expect(invalidate).not.toHaveBeenCalled()
    await fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0])
    expect(invalidate).toHaveBeenCalledWith({ predicate: expect.any(Function) })
    expect(onClose).toHaveBeenCalledTimes(1)
    // Ends the run that is still being followed.
    mockRead.mockResolvedValue({ status: 'succeeded', progress: { changed: 2, processed: 3000, total: 3000 } })
    await view.unmount()
  })

  it('says so when applying every rule would change nothing, or the count failed', async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network')).mockResolvedValue({ changeCount: 0 })
    const onClose = jest.fn()
    const { view } = await renderOffer(onClose, <RuleApplySheet onClose={onClose} target="all" />)

    expect(await view.findByText('Your transactions could not be checked right now.')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(await view.findByText('No existing transactions would change.')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /^Apply to/ })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says when another run is already going', async () => {
    mockWrite.mockImplementation(async (_endpoint: { path: string }, options: { body: { dryRun: boolean } }) => {
      if (options.body.dryRun) return { changeCount: 2 }
      throw new ApiError('http', 409)
    })
    const { view } = await renderOffer()

    await waitFor(() => expect(view.getByText('2 existing transactions would change.')).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: 'Apply to 2 transactions' }))
    await waitFor(() => expect(view.getByText('Rules are already being applied. Wait for that to finish, then try again.')).toBeOnTheScreen())
  })
})
