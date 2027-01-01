import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { CategoryCreateRoute } from './category-manage-route'
import { categoriesKey } from './use-categories'
import { categoryEditUnknownKey } from './use-category-write'

const category = (categoryKey: number, name: string) => ({ categoryKey, name, textColor: '#FFFFFF', bgColor: '#2563EB', icon: 'folder', isSystemCategory: false, childCategory: [] })
const before = { categories: [category(1, 'Food')] }
const arrived = { categories: [category(1, 'Food'), category(2, 'Travel')] }
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockReplace = jest.fn()

jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed' }) }))
jest.mock('expo-router', () => ({ Redirect: () => null, useLocalSearchParams: () => ({}), usePreventRemove: () => jest.fn(), useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: jest.fn() }
  return { useProductRuntime: () => value }
})

const ANOTHER = { name: 'Create another category' }
const ARRIVED = /^This category wasn't sent\. One with the same name/
const UP_TO_DATE = /^Your categories are up to date\. Check whether the new one is there/

const setup = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } })
  client.setQueryData(categoriesKey(3), before)
  const open = () => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}><CategoryCreateRoute /></QueryClientProvider></I18nextProvider>)
  const create = async (view: Awaited<ReturnType<typeof open>>, name: string) => {
    await fireEvent.changeText(view.getByLabelText('Name'), name)
    await fireEvent.press(view.getByRole('button', { name: 'Review category' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm category' }))
  }
  /** Opens the form on the one without an answer and goes on to another, for which everything is still filled in. */
  const another = async () => {
    const view = await open()
    await waitFor(() => expect(view.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(view.getByRole('button', ANOTHER))
    expect(view.getByLabelText('Name').props.value).toBe('Travel')
    return view
  }
  /** Loses the answer to the first "Travel", closes the form, opens it again and goes on to another. */
  const loseFirst = async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const view = await open()
    await create(view, 'Travel')
    await waitFor(() => expect(view.getByText(UP_TO_DATE)).toBeOnTheScreen())
    expect(view.queryByRole('button', { name: 'Confirm category' })).not.toBeOnTheScreen()
    await view.unmount()
    return another()
  }
  return { another, client, create, loseFirst, open }
}

describe('creating a category after one without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockResolvedValue(before)
    mockWrite.mockResolvedValue({ category: { categoryKey: 9, name: 'Travel', icon: 'folder', bgColor: '#2563EB' } })
  })

  it('can be done once the list has been read, without signing in again', async () => {
    const { client, create, loseFirst } = await setup()
    const view = await loseFirst()
    await create(view, 'Travel')
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/settings/categories'))
    expect(mockWrite).toHaveBeenCalledTimes(2)
    // Nothing was found, so it is the same save: the API makes it once, whichever request arrives.
    expect(mockWrite.mock.calls[0][1].requestKey).toEqual(expect.any(String))
    expect(mockWrite.mock.calls[1][1].requestKey).toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('stays blocked while the list could not be read', async () => {
    const { client, create, open } = await setup()
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    mockRead.mockRejectedValue(new ApiError('network'))
    const view = await open()
    await create(view, 'Travel')
    await waitFor(() => expect(view.getByText(/^Your categories could not be refreshed/)).toBeOnTheScreen())
    await view.unmount()
    const again = await open()
    await waitFor(() => expect(again.getByText(/^Your categories could not be refreshed/)).toBeOnTheScreen())
    expect(again.queryByRole('button', ANOTHER)).toBeNull()
    expect(again.queryByRole('button', { name: 'Confirm category' })).not.toBeOnTheScreen()
    client.clear()
  })

  it('shows the one without an answer again when the form was closed before the list was read, or after', async () => {
    const { another, client, create, open } = await setup()
    let answer: (categories: typeof arrived) => void = () => undefined
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve })).mockResolvedValue(arrived)
    const closed = await open()
    await fireEvent.changeText(closed.getByLabelText('Color'), '#AA0000')
    await create(closed, 'Travel')
    await waitFor(() => expect(closed.getByText(/^Refreshing your categories/)).toBeOnTheScreen())
    expect(closed.queryByRole('button', ANOTHER)).toBeNull()
    await closed.unmount()
    await act(async () => { answer(arrived) })
    const read = await open()
    await waitFor(() => expect(read.getByText(UP_TO_DATE)).toBeOnTheScreen())
    expect(read.queryByRole('button', { name: 'Confirm category' })).toBeNull()
    await read.unmount()
    const view = await another()
    expect(view.getByLabelText('Color').props.value).toBe('#AA0000')
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('shows the one without an answer when that is only known after the form was opened again, and keeps the second one', async () => {
    const { client, create, open } = await setup()
    let lose: (error: Error) => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_, reject) => { lose = reject }))
    const closed = await open()
    await create(closed, 'Travel')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await closed.unmount()
    const form = await open()
    await fireEvent.changeText(form.getByLabelText('Name'), 'Books')
    await fireEvent.press(form.getByRole('button', { name: 'Review category' }))
    await act(async () => { lose(new ApiError('network')) })
    await waitFor(() => expect(form.getByText(UP_TO_DATE)).toBeOnTheScreen())
    expect(form.getByLabelText('Name: Travel')).toBeOnTheScreen()
    await fireEvent.press(form.getByRole('button', ANOTHER))
    expect(form.getByLabelText('Name').props.value).toBe('Books')
    client.clear()
  })

  it('reads the list and sends, when it was an edit elsewhere that got no answer, and says so when it cannot', async () => {
    const { client, create, open } = await setup()
    const form = await open()
    await act(async () => { client.setQueryData(categoryEditUnknownKey(3), { type: 'edit', categoryId: 5, payload: { countsAsSpending: false } }) })
    mockRead.mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(before)
    await create(form, 'Travel')
    await waitFor(() => expect(form.getByText(/^It isn't known whether the category was saved/)).toBeOnTheScreen())
    expect(mockWrite).not.toHaveBeenCalled()
    await fireEvent.press(form.getByRole('button', { name: 'Confirm category' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    client.clear()
  })

  it('sends nothing when the lost request arrived after the list was read, says so, and keeps what was typed', async () => {
    const { client, create, loseFirst } = await setup()
    const view = await loseFirst()
    mockRead.mockResolvedValue(arrived)
    await create(view, 'Rent')
    await waitFor(() => expect(view.getByText(ARRIVED)).toBeOnTheScreen())
    expect(view.queryByText(UP_TO_DATE)).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Confirm category' })).not.toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Back to Categories' })).toBeOnTheScreen()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(categoriesKey(3))).toEqual(arrived)
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    expect(view.getByLabelText('Name').props.value).toBe('Rent')
    client.clear()
  })

  it('stops nothing when the list already showed the lost one', async () => {
    const { client, create, loseFirst } = await setup()
    mockRead.mockResolvedValue(arrived)
    const view = await loseFirst()
    await create(view, 'Hotels')
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/settings/categories'))
    expect(mockWrite).toHaveBeenCalledTimes(2)
    client.clear()
  })

  it('lets a second one with the same name be made on purpose, once the person was told', async () => {
    const { client, create, loseFirst } = await setup()
    const view = await loseFirst()
    mockRead.mockResolvedValue(arrived)
    await create(view, 'Travel')
    await waitFor(() => expect(view.getByText(ARRIVED)).toBeOnTheScreen())
    expect(view.getByText('If you send the same one again, you may have it twice')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Edit details' }))
    await create(view, 'Travel')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // The first one is there, so this is another one.
    expect(mockWrite.mock.calls[1][1].requestKey).not.toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('sends nothing, and can be confirmed again, when the list cannot be read before the second one', async () => {
    const { client, create, loseFirst } = await setup()
    const view = await loseFirst()
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await create(view, 'Travel')
    await waitFor(() => expect(view.getByText(/^This was cancelled before it was sent\./)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await fireEvent.press(view.getByRole('button', { name: 'Confirm category' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    client.clear()
  })

  it('does not read the list first when nothing was lost', async () => {
    const { client, create, open } = await setup()
    await create(await open(), 'Travel')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    expect(mockRead).not.toHaveBeenCalled()
    client.clear()
  })
})
