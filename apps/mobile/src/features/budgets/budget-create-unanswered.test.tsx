import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { BudgetCreateRoute } from './budget-create-route'

// Every budget made with the form has the name the server gives it.
const budget = (budgetKey: number) => ({ budgetKey, name: 'My Budget', budgetTemplates: [], visibility: 'household' })
const before = { budgets: [budget(7)] }
const arrived = { budgets: [budget(7), budget(8)] }
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockReplace = jest.fn()
const mockBlockAccess = jest.fn()

jest.mock('expo-router', () => ({
  useRoute: () => ({ key: 'visit' }),
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ replace: mockReplace }),
}))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' } }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ readOnly: false }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => false }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: { path: string }) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: (reason: string) => mockBlockAccess(reason) }
  return { useProductRuntime: () => value }
})

const ANOTHER = { name: 'Create another budget' }
const CREATE = { name: 'Create budget' }

/** The first answer is what the form opens with; the rest is what it finds after that. */
const answerInventory = (after: () => Promise<unknown>) => {
  let reads = 0
  mockRead.mockImplementation(({ path }: { path: string }) => {
    if (path !== '/v1/budget') return Promise.resolve({ budgets: [] })
    reads += 1
    return reads === 1 ? Promise.resolve(before) : after()
  })
}

const setup = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } })
  const show = () => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}><BudgetCreateRoute /></QueryClientProvider></I18nextProvider>)
  /** A household of two, whose create gets no answer. */
  const loseFirst = async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const view = await show()
    await waitFor(() => expect(view.getByRole('button', { name: 'Continue' })).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', { name: '+ Household size' }))
    for (let step = 0; step < 3; step += 1) await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    await fireEvent.press(view.getByRole('button', CREATE))
    return view
  }
  return { client, loseFirst, show }
}

describe('creating a budget after one without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockReset()
    mockWrite.mockReset().mockResolvedValue({ budgetKey: 9 })
  })

  it('offers another one only once the budgets have been read, and keeps what was typed', async () => {
    const { client, loseFirst } = await setup()
    answerInventory(() => Promise.reject(new ApiError('network')))
    const form = await loseFirst()
    await waitFor(() => expect(form.getByText(/^Your budgets could not be refreshed/)).toBeOnTheScreen())
    expect(form.queryByRole('button', ANOTHER)).toBeNull()
    expect(form.queryByRole('button', CREATE)).toBeNull()

    mockRead.mockResolvedValue(before)
    await fireEvent.press(form.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(form.getByText('No new budget was found')).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toEqual(mockWrite.mock.calls[0][1].body)
    expect(mockWrite.mock.calls[1][1].body).toMatchObject({ houseHoldSize: 2 })
    // Nothing was found, so it is the same save: the API makes it once, whichever request arrives.
    expect(mockWrite.mock.calls[0][1].requestKey).toEqual(expect.any(String))
    expect(mockWrite.mock.calls[1][1].requestKey).toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('cannot be created while the budgets are being read', async () => {
    const { client, loseFirst } = await setup()
    let answer: (budgets: typeof arrived) => void = () => undefined
    answerInventory(() => new Promise((resolve) => { answer = resolve }))
    const form = await loseFirst()
    expect(form.queryByRole('button', ANOTHER)).toBeNull()
    expect(form.getByRole('button', CREATE)).toBeDisabled()
    await act(async () => { answer(arrived) })
    await waitFor(() => expect(form.getByText('One new budget was found')).toBeOnTheScreen())
    client.clear()
  })

  it('shows the one without an answer again when the page was closed before the budgets were read, or after', async () => {
    const { client, loseFirst, show } = await setup()
    let answer: (budgets: typeof arrived) => void = () => undefined
    answerInventory(() => new Promise((resolve) => { answer = resolve }))
    await (await loseFirst()).unmount()
    mockRead.mockResolvedValue(arrived)
    await act(async () => { answer(arrived) })
    for (let opened = 0; opened < 2; opened += 1) {
      const form = await show()
      await waitFor(() => expect(form.getByText('One new budget was found')).toBeOnTheScreen())
      await form.unmount()
    }
    const form = await show()
    await waitFor(() => expect(form.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toEqual(mockWrite.mock.calls[0][1].body)
    client.clear()
  })

  it('reads the budgets again when the page is left and opened again', async () => {
    const { client, loseFirst, show } = await setup()
    answerInventory(() => Promise.reject(new ApiError('network')))
    const first = await loseFirst()
    await waitFor(() => expect(first.getByText(/^Your budgets could not be refreshed/)).toBeOnTheScreen())
    await first.unmount()
    mockRead.mockResolvedValue(arrived)
    const form = await show()
    // Only the one that wasn't there when the lost budget was sent.
    await waitFor(() => expect(form.getByText('One new budget was found')).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toMatchObject({ houseHoldSize: 2 })
    client.clear()
  })

  it('sends nothing when a new one has appeared, says so, and sends it when asked again', async () => {
    const { client, loseFirst } = await setup()
    answerInventory(() => Promise.resolve(before))
    const form = await loseFirst()
    await waitFor(() => expect(form.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    mockRead.mockResolvedValue(arrived)
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(form.getByText(/^This budget wasn't sent/)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(form.queryByRole('button', CREATE)).toBeNull()
    expect(form.getByText('If you send the same one again, you may have it twice')).toBeOnTheScreen()
    expect(form.getByRole('button', { name: 'Back to Budgets' })).toBeOnTheScreen()
    await fireEvent.press(form.getByRole('button', { name: 'Edit details' }))
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // The first one is there, so this is another one.
    expect(mockWrite.mock.calls[1][1].requestKey).not.toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('sends nothing, and can be created again, when the budgets cannot be read before the second one', async () => {
    const { client, loseFirst } = await setup()
    answerInventory(() => Promise.resolve(before))
    const form = await loseFirst()
    await waitFor(() => expect(form.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(form.getByText(/^The budget could not be created/)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await fireEvent.press(form.getByRole('button', CREATE))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    client.clear()
  })

  it('asks for the second factor when reading the budgets needs it', async () => {
    const { client, loseFirst } = await setup()
    answerInventory(() => Promise.reject(new ApiError('mfa-required')))
    await loseFirst()
    await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    client.clear()
  })
})
