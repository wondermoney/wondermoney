import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { PortfolioCreateRoute } from './portfolio-create-route'
import { PortfoliosRoute } from './portfolios-route'
import { portfolioCreateUnknownKey, portfoliosKey } from './query-keys'

const portfolio = (portfolioKey: number, name: string) => ({ portfolioKey, name, balance: 0, currencyKey: { code: 'EUR' }, appuserCurrencyCode: 'EUR' })
const before = { portfolios: [portfolio(3, 'Broker')] }
const arrived = { portfolios: [...before.portfolios, portfolio(4, 'Pension')] }
/** What the server answers for the list; an error is thrown. */
let mockList: unknown = before
const mockListRead = jest.fn()
const mockWrite = jest.fn()
const mockReplace = jest.fn()
const mockBlockAccess = jest.fn()
/** Holds the next answer for the list back. */
let mockHold: Promise<unknown> | null = null
let refreshPage: () => Promise<void> = async () => undefined

const mockUseEffect = useEffect
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => mockUseEffect(effect, [effect]), usePreventRemove: () => jest.fn(), useRouter: () => ({ push: jest.fn(), replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const read = async ({ path }: { path: string }) => {
    if (path !== '/v1/portfolio') throw new (jest.requireActual<typeof import('@/lib/api/errors')>('@/lib/api/errors').ApiError)('network')
    mockListRead()
    if (mockHold) { const held = mockHold; mockHold = null; return held }
    if (mockList instanceof Error) throw mockList
    return mockList
  }
  const value = { runtime: { epochId: 3, apiClient: { read, write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: (reason: string) => mockBlockAccess(reason), signOut: jest.fn() }
  return { useProductRuntime: () => value }
})
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [], currencyCode: 'EUR' } }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/features/household/use-household-members', () => ({
  useHouseholdMembers: () => jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS,
}))
jest.mock('./use-portfolio-currencies', () => ({ usePortfolioCurrencies: () => ({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }] } }) }))
jest.mock('./use-dividends-available', () => ({ useDividendsAvailable: () => false }))
jest.mock('./use-realized-gains', () => ({ useRealizedGains: () => ({ refetch: jest.fn() }) }))
jest.mock('./use-upcoming-dividends', () => ({ useUpcomingDividends: () => ({ refetch: jest.fn() }) }))
jest.mock('./use-portfolio-resource', () => ({ usePortfolioResource: () => ({ state: { status: 'loading' }, isAccessTransition: false, refetch: jest.fn() }) }))
jest.mock('./portfolios-screen', () => ({
  PortfoliosScreen: ({ onRefresh }: { onRefresh: () => Promise<void> }) => { refreshPage = onRefresh; return null },
}))

const ANOTHER = { name: 'Create another portfolio' }
const MAY_EXIST = 'The portfolio may have been created'
const ARRIVED = /^This portfolio wasn't sent\. One with the same name/

const setup = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } })
  const show = (page: 'form' | 'list') => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{page === 'form' ? <PortfolioCreateRoute /> : <PortfoliosRoute />}</QueryClientProvider></I18nextProvider>)
  const create = async (view: Awaited<ReturnType<typeof show>>, name: string) => {
    await fireEvent.changeText(view.getByLabelText('Portfolio name'), name)
    await fireEvent.press(view.getByRole('button', { name: 'Review portfolio' }))
    await fireEvent.press(view.getByRole('button', { name: 'Create portfolio' }))
  }
  /** Opens the form on the one without an answer and goes on to another, for which everything is still filled in. */
  const another = async () => {
    const form = await show('form')
    await waitFor(() => expect(form.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    expect(form.getByLabelText('Portfolio name').props.value).toBe('Pension')
    return form
  }
  /** Loses the answer to the first "Pension", and closes the form. */
  const loseFirst = async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const view = await show('form')
    await create(view, 'Pension')
    await waitFor(() => expect(view.getByText(/^Your portfolios (are up to date|could not be refreshed)/)).toBeOnTheScreen())
    expect(view.getByText(MAY_EXIST)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Create portfolio' })).not.toBeOnTheScreen()
    await view.unmount()
  }
  return { another, client, create, loseFirst, show }
}

describe('creating a portfolio after one without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockList = before
    mockHold = null
    mockWrite.mockReset().mockResolvedValue({ portfolioId: 9 })
  })

  it('shows the one without an answer when another is confirmed before the page has heard of it', async () => {
    const { client, show } = await setup()
    const form = await show('form')
    await fireEvent.changeText(form.getByLabelText('Portfolio name'), 'Crypto')
    await fireEvent.press(form.getByRole('button', { name: 'Review portfolio' }))
    const confirm = form.getByRole('button', { name: 'Create portfolio' })
    // The page is told of this a moment later.
    client.setQueryData(portfolioCreateUnknownKey(3), { id: -1, payload: { name: 'Pension', currencyId: 1 }, reviewed: false })
    await fireEvent.press(confirm)
    await waitFor(() => expect(form.getByText('Pension')).toBeOnTheScreen())
    expect(form.getByText(MAY_EXIST)).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
    client.clear()
  })

  it('shows the one without an answer when that is only known after the form was opened again, and keeps the second one', async () => {
    const { client, create, show } = await setup()
    let lose: (error: Error) => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_, reject) => { lose = reject }))
    const closed = await show('form')
    await create(closed, 'Pension')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await closed.unmount()
    const form = await show('form')
    await fireEvent.changeText(form.getByLabelText('Portfolio name'), 'Crypto')
    await fireEvent.press(form.getByRole('button', { name: 'Review portfolio' }))
    await act(async () => { lose(new ApiError('network')) })
    await fireEvent.press(form.getByRole('button', { name: 'Create portfolio' }))
    await waitFor(() => expect(form.getByText(MAY_EXIST)).toBeOnTheScreen())
    expect(form.getByText('Pension')).toBeOnTheScreen()
    await fireEvent.press(await form.findByRole('button', ANOTHER))
    expect(form.getByLabelText('Portfolio name').props.value).toBe('Crypto')
    await fireEvent.press(form.getByRole('button', { name: 'Review portfolio' }))
    await fireEvent.press(form.getByRole('button', { name: 'Create portfolio' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toMatchObject({ name: 'Crypto' })
    client.clear()
  })

  it('can be done once the portfolios have been read, without signing in again', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    await create(await another(), 'Pension')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // Nothing was found, so it is the same save: the API makes it once, whichever request arrives.
    expect(mockWrite.mock.calls[0][1].requestKey).toEqual(expect.any(String))
    expect(mockWrite.mock.calls[1][1].requestKey).toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('stays blocked while the portfolios cannot be read', async () => {
    const { client, loseFirst, show } = await setup()
    mockList = new ApiError('network')
    await loseFirst()
    const form = await show('form')
    await waitFor(() => expect(form.getByText(/^Your portfolios could not be refreshed/)).toBeOnTheScreen())
    expect(form.queryByLabelText('Portfolio name')).not.toBeOnTheScreen()
    expect(form.queryByRole('button', ANOTHER)).toBeNull()
    client.clear()
  })

  it('shows the one without an answer again after the portfolios page has read them', async () => {
    const { another, client, loseFirst, show } = await setup()
    mockList = new ApiError('network')
    await loseFirst()
    const page = await show('list')
    await waitFor(() => expect(mockListRead.mock.calls.length).toBeGreaterThanOrEqual(3))
    mockList = before
    await act(async () => { await refreshPage() })
    await page.unmount()
    await another()
    client.clear()
  })

  it('sends nothing when one with the same name has appeared, says so, and sends it when asked again', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    const form = await another()
    mockList = arrived
    await create(form, 'Pension')
    await waitFor(() => expect(form.getByText(ARRIVED)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(portfoliosKey(3))).toEqual(arrived)
    expect(form.queryByRole('button', { name: 'Create portfolio' })).not.toBeOnTheScreen()
    expect(form.getByText('If you send the same one again, you may have it twice')).toBeOnTheScreen()
    await fireEvent.press(form.getByRole('button', { name: 'Edit' }))
    await create(form, 'Pension')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // The first one is there, so this is another one.
    expect(mockWrite.mock.calls[1][1].requestKey).not.toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('sends nothing, and can be confirmed again, when the portfolios cannot be read before the second one', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    const form = await another()
    mockList = new ApiError('network')
    await create(form, 'Pension')
    await waitFor(() => expect(form.getByRole('button', { name: 'Create portfolio' })).toBeEnabled())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    mockList = before
    await fireEvent.press(form.getByRole('button', { name: 'Create portfolio' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    client.clear()
  })

  it('shows the one without an answer again when the form was closed before the portfolios were read', async () => {
    const { another, client, create, show } = await setup()
    let answer: (portfolios: typeof arrived) => void = () => undefined
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    mockHold = new Promise((resolve) => { answer = resolve as typeof answer })
    const closed = await show('form')
    await create(closed, 'Pension')
    await waitFor(() => expect(closed.getByText('Refreshing your portfolios…')).toBeOnTheScreen())
    expect(closed.queryByRole('button', ANOTHER)).toBeNull()
    await closed.unmount()
    mockList = arrived
    await act(async () => { answer(arrived) })
    const form = await show('form')
    expect(form.getByText(MAY_EXIST)).toBeOnTheScreen()
    await form.unmount()
    await another()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('keeps the list of the portfolios page when the slower read of the form is answered with an older one', async () => {
    const { client, create, show } = await setup()
    client.setQueryData(portfoliosKey(3), before)
    await show('list')
    let answerForm: (portfolios: typeof before) => void = () => undefined
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const form = await show('form')
    mockHold = new Promise((resolve) => { answerForm = resolve as typeof answerForm })
    mockList = arrived
    await create(form, 'Pension')
    await waitFor(() => expect(client.getQueryData(portfoliosKey(3))).toEqual(arrived))
    await act(async () => { answerForm(before) })
    await waitFor(() => expect(form.getByText(/^Your portfolios are up to date/)).toBeOnTheScreen())
    expect(client.getQueryData(portfoliosKey(3))).toEqual(arrived)
    client.clear()
  })

  it('asks for the second factor when reading the portfolios needs it', async () => {
    const { client, loseFirst } = await setup()
    mockList = new ApiError('mfa-required')
    await loseFirst()
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    client.clear()
  })

  it('does not read the portfolios first when nothing was lost', async () => {
    const { client, create, show } = await setup()
    await create(await show('form'), 'Pension')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    expect(mockListRead).not.toHaveBeenCalled()
    client.clear()
  })
})
