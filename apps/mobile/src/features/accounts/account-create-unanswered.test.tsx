import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { OnboardingCreateAccountRoute } from '@/features/onboarding/onboarding-create-account-route'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { OfflineAccountCreateRoute } from './offline-account-create-route'
import { accountsKey } from './query-keys'

const before = { accounts: [{ accountKey: 3, accountName: 'Cash' }] }
const arrived = { accounts: [...before.accounts, { accountKey: 4, accountName: 'Reserve' }] }
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockReplace = jest.fn()
const mockBlockAccess = jest.fn()

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ version: '3' }),
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ replace: mockReplace }),
}))
jest.mock('@/features/root/first-screen', () => ({ useFirstScreenReady: () => undefined }))
jest.mock('@/features/onboarding/use-complete-onboarding', () => ({ useCompleteOnboarding: () => ({ isPending: false, mutateAsync: jest.fn().mockResolvedValue(undefined) }) }))
jest.mock('./use-created-account', () => ({ useCreatedAccount: () => ({ snapshot: () => [{ accountKey: 3 }], find: async () => null }) }))
jest.mock('./use-offline-account-options', () => ({ useOfflineAccountOptions: () => ({
  currencies: { data: { currencies: [{ currencyKey: 151, code: 'EUR', description: 'Euro' }] } },
  institutions: { data: { accountFinancialInstitutions: [] }, refetch: jest.fn() },
  isAccessTransition: false, isLoading: false, error: null, refetch: jest.fn(),
}) }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: (reason: string) => mockBlockAccess(reason) }
  return { useProductRuntime: () => value }
})

const UNREAD = /^Your accounts could not be refreshed/
const ARRIVED = /^This account wasn't sent\. One with the same name/
type Page = 'accounts' | 'onboarding'

const setup = async (page: Page) => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } })
  const confirm = page === 'accounts' ? 'Create manual account' : 'Save account only'
  const show = () => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{page === 'accounts' ? <OfflineAccountCreateRoute /> : <OnboardingCreateAccountRoute />}</QueryClientProvider></I18nextProvider>)
  type View = Awaited<ReturnType<typeof show>>
  const send = async (view: View) => {
    await fireEvent.press(view.getByRole('button', { name: 'Review account' }))
    await fireEvent.press(view.getByRole('button', { name: confirm }))
  }
  const create = async (view: View) => {
    await fireEvent.changeText(view.getByLabelText('Account name'), 'Reserve')
    await fireEvent.changeText(view.getByLabelText('Opening/current balance'), '25')
    if (page === 'accounts') {
      await fireEvent.press(view.getByRole('button', { name: /^Currency/ }))
      await fireEvent.press(view.getByRole('radio', { name: 'EUR · Euro' }))
    }
    await send(view)
  }
  const loseFirst = async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const view = await show()
    await create(view)
    await waitFor(() => expect(view.getByText('Check your accounts first')).toBeOnTheScreen())
    return view
  }
  return { client, confirm, loseFirst, send, show }
}

describe.each<Page>(['accounts', 'onboarding'])('creating an account after one without an answer, from %s', (page) => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockReset().mockResolvedValue(before)
    mockWrite.mockReset().mockResolvedValue({ accountKey: 9 })
  })

  it('offers another one only once the accounts have been read, and keeps what was typed', async () => {
    const { client, confirm, loseFirst, send } = await setup(page)
    mockRead.mockRejectedValue(new ApiError('network'))
    const form = await loseFirst()
    await waitFor(() => expect(form.getByText(UNREAD)).toBeOnTheScreen())
    expect(form.queryByRole('button', { name: 'Create another account' })).toBeNull()
    expect(form.queryByRole('button', { name: confirm })).toBeNull()

    mockRead.mockResolvedValue(before)
    await fireEvent.press(form.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(form.getByText('Your accounts are up to date. None of them has this name.')).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Create another account' }))
    expect(form.getByLabelText('Account name').props.value).toBe('Reserve')
    expect(form.getByLabelText('Opening/current balance').props.value).toBe('25')
    await send(form)
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toMatchObject({ name: 'Reserve', currentBalance: 25, currencyId: 151, returnAccountKey: true })
    // Nothing was found, so it is the same save: the API makes it once, whichever request arrives.
    expect(mockWrite.mock.calls[0][1].requestKey).toEqual(expect.any(String))
    expect(mockWrite.mock.calls[1][1].requestKey).toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('does not offer another one while the accounts are being read', async () => {
    const { client, loseFirst } = await setup(page)
    let answer: (accounts: typeof arrived) => void = () => undefined
    mockRead.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const form = await loseFirst()
    expect(form.getByText('Refreshing your accounts…')).toBeOnTheScreen()
    expect(form.queryByRole('button', { name: 'Create another account' })).toBeNull()
    await act(async () => { answer(arrived) })
    await waitFor(() => expect(form.getByText('Your accounts are up to date. One of them has this name.')).toBeOnTheScreen())
    expect(client.getQueryData(accountsKey(3))).toEqual(arrived)
    client.clear()
  })

  it('shows the one without an answer again when the page was closed before the accounts were read, or after', async () => {
    const { client, confirm, loseFirst, show } = await setup(page)
    let answer: (accounts: typeof arrived) => void = () => undefined
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve })).mockResolvedValue(arrived)
    const closed = await loseFirst()
    expect(closed.getByText('Refreshing your accounts…')).toBeOnTheScreen()
    await closed.unmount()
    await act(async () => { answer(arrived) })
    for (let opened = 0; opened < 2; opened += 1) {
      const form = await show()
      expect(form.getByText('Check your accounts first')).toBeOnTheScreen()
      expect(form.queryByRole('button', { name: confirm })).toBeNull()
      await waitFor(() => expect(form.getByText('Your accounts are up to date. One of them has this name.')).toBeOnTheScreen())
      await form.unmount()
    }
    const form = await show()
    await waitFor(() => expect(form.getByRole('button', { name: 'Create another account' })).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Create another account' }))
    expect(form.getByLabelText('Account name').props.value).toBe('Reserve')
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('reads the accounts again when the page is left and opened again', async () => {
    const { client, loseFirst, show } = await setup(page)
    mockRead.mockRejectedValue(new ApiError('network'))
    await (await loseFirst()).unmount()
    mockRead.mockResolvedValue(before)
    const form = await show()
    await waitFor(() => expect(form.getByRole('button', { name: 'Create another account' })).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Create another account' }))
    expect(form.getByLabelText('Account name').props.value).toBe('Reserve')
    client.clear()
  })

  it('sends nothing when one with the same name has appeared, says so, and sends it when asked again', async () => {
    const { client, confirm, loseFirst, send } = await setup(page)
    const form = await loseFirst()
    await waitFor(() => expect(form.getByRole('button', { name: 'Create another account' })).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Create another account' }))
    mockRead.mockResolvedValue(arrived)
    await send(form)
    await waitFor(() => expect(form.getByText(ARRIVED)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(form.queryByRole('button', { name: confirm })).toBeNull()
    expect(form.getByText('If you send the same one again, you may have it twice')).toBeOnTheScreen()
    expect(form.getByRole('button', { name: 'Check accounts' })).toBeOnTheScreen()
    await fireEvent.press(form.getByRole('button', { name: 'Edit details' }))
    expect(form.getByLabelText('Account name').props.value).toBe('Reserve')
    await send(form)
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // The first one is there, so this is another one.
    expect(mockWrite.mock.calls[1][1].requestKey).not.toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('sends nothing, and can be confirmed again, when the accounts cannot be read before the second one', async () => {
    const { client, confirm, loseFirst, send } = await setup(page)
    const form = await loseFirst()
    await waitFor(() => expect(form.getByRole('button', { name: 'Create another account' })).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Create another account' }))
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await send(form)
    await waitFor(() => expect(form.getByText("This account wasn't sent. You can try again.")).toBeOnTheScreen())
    expect(form.getByRole('button', { name: confirm })).toBeEnabled()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await fireEvent.press(form.getByRole('button', { name: confirm }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    client.clear()
  })

  it('goes to the accounts without waiting for a connection', async () => {
    const { client, loseFirst } = await setup(page)
    const form = await loseFirst()
    jest.spyOn(client, 'invalidateQueries').mockReturnValue(new Promise(() => undefined))
    await fireEvent.press(form.getByRole('button', { name: 'Check accounts' }))
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(page === 'accounts' ? '/accounts' : '/'))
    client.clear()
  })

  it('asks for the second factor when reading the accounts needs it', async () => {
    const { client, loseFirst } = await setup(page)
    mockRead.mockRejectedValue(new ApiError('mfa-required'))
    await loseFirst()
    await waitFor(() => expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required'))
    client.clear()
  })
})
