import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert, RefreshControl, type RefreshControlProps } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { CategoriesRoute } from './categories-route'
import { CategoryCreateRoute } from './category-manage-route'
import { categoriesKey } from './use-categories'

// The switch is there for the app's own categories only.
const category = (categoryKey: number, name: string) => ({ categoryKey, name, textColor: '#FFFFFF', bgColor: '#2563EB', icon: 'folder', isSystemCategory: name === 'Food', countsAsSpending: true, childCategory: [] })
const before = { categories: [category(1, 'Food')] }
const mockRead = jest.fn()
const mockWrite = jest.fn()

jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
const mockUseEffect = useEffect
jest.mock('expo-router', () => ({
  Redirect: () => null,
  useFocusEffect: (effect: () => void) => mockUseEffect(effect, [effect]),
  useLocalSearchParams: () => ({}),
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: jest.fn() }
  return { useProductRuntime: () => value }
})

const setup = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0, networkMode: 'always' } } })
  client.setQueryData(categoriesKey(3), before)
  const open = (page: React.ReactElement) => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{page}</QueryClientProvider></I18nextProvider>)
  const create = async (view: Awaited<ReturnType<typeof open>>) => {
    await fireEvent.changeText(view.getByLabelText('Name'), 'Travel')
    await fireEvent.press(view.getByRole('button', { name: 'Review category' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm category' }))
  }
  return { client, create, open }
}
// The preset's RefreshControl renders without its props; it keeps the last one mounted instead.
const pullToRefresh = () => act(async () => { (RefreshControl as unknown as { latestRef: { props: RefreshControlProps } }).latestRef.props.onRefresh!() })
const PAUSED = /^Category changes are paused/

describe('the list of categories after a save without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockResolvedValue(before)
    mockWrite.mockRejectedValue(new ApiError('network'))
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  })
  afterEach(() => onlineManager.setOnline(true))

  it('lets categories be changed again once it was read, when the create page could not read it', async () => {
    const { client, create, open } = await setup()
    mockRead.mockRejectedValue(new ApiError('network'))
    const form = await open(<CategoryCreateRoute />)
    await create(form)
    await waitFor(() => expect(form.getByText(/^Your categories could not be refreshed/)).toBeOnTheScreen())
    await form.unmount()

    // Still no connection: it stays paused, and a refresh that works ends it.
    const list = await open(<CategoriesRoute />)
    await waitFor(() => expect(list.getByRole('button', { name: 'Retry' })).toBeOnTheScreen())
    expect(list.getByText(PAUSED)).toBeOnTheScreen()
    expect(list.getByRole('button', { name: 'Create category' })).toBeDisabled()
    mockRead.mockResolvedValue({ categories: [...before.categories, category(2, 'Travel')] })
    await pullToRefresh()
    await waitFor(() => expect(list.getByRole('button', { name: 'Create category' })).toBeEnabled())
    expect(list.queryByText(PAUSED)).not.toBeOnTheScreen()
    expect(list.getByText('Travel')).toBeOnTheScreen()
    client.clear()
  })

  it('reads itself again when it opens with a save still open', async () => {
    const { client, create, open } = await setup()
    mockRead.mockRejectedValue(new ApiError('network'))
    const form = await open(<CategoryCreateRoute />)
    await create(form)
    await waitFor(() => expect(form.getByText(/^Your categories could not be refreshed/)).toBeOnTheScreen())
    await form.unmount()
    mockRead.mockResolvedValue(before)
    const list = await open(<CategoriesRoute />)
    await waitFor(() => expect(list.getByRole('button', { name: 'Create category' })).toBeEnabled())
    client.clear()
  })

  it('lets categories be changed again after "Counts as spending" got no answer, and shows what was saved', async () => {
    const { client, open } = await setup()
    mockRead.mockResolvedValue({ categories: [{ ...category(1, 'Food'), countsAsSpending: false }] })
    const list = await open(<CategoriesRoute />)
    await fireEvent(list.getByRole('switch'), 'valueChange', false)
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    // What was saved first: until the write fails, nothing is paused and the button is still enabled.
    await waitFor(() => expect(list.getByRole('switch').props.value).toBe(false))
    await waitFor(() => expect(list.getByRole('button', { name: 'Create category' })).toBeEnabled())
    expect(list.getByRole('switch')).toBeEnabled()
    client.clear()
  })

  it('stays paused after "Counts as spending" until a refresh works', async () => {
    const { client, open } = await setup()
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    const list = await open(<CategoriesRoute />)
    await fireEvent(list.getByRole('switch'), 'valueChange', false)
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(1))
    expect(list.getByText(PAUSED)).toBeOnTheScreen()
    await pullToRefresh()
    await waitFor(() => expect(list.queryByText(PAUSED)).not.toBeOnTheScreen())
    client.clear()
  })

  it('lets categories be changed again by itself when the connection is back', async () => {
    const { client, create, open } = await setup()
    mockRead.mockRejectedValue(new ApiError('network'))
    const form = await open(<CategoryCreateRoute />)
    await create(form)
    await waitFor(() => expect(form.getByText(/^Your categories could not be refreshed/)).toBeOnTheScreen())
    await form.unmount()

    onlineManager.setOnline(false)
    mockRead.mockResolvedValue(before)
    const list = await open(<CategoriesRoute />)
    await waitFor(() => expect(client.getQueryState(categoriesKey(3))?.fetchStatus).toBe('paused'))
    expect(list.getByText(PAUSED)).toBeOnTheScreen()
    await act(async () => { onlineManager.setOnline(true) })
    await waitFor(() => expect(list.getByRole('button', { name: 'Create category' })).toBeEnabled())
    client.clear()
  })

  it('says that it may have been saved when the form is left', async () => {
    const { client, create, open } = await setup()
    const form = await open(<CategoryCreateRoute />)
    await fireEvent.changeText(form.getByLabelText('Name'), 'Travel')
    await fireEvent.press(form.getByRole('button', { name: 'Close' }))
    expect(Alert.alert).toHaveBeenLastCalledWith('Discard category changes?', 'Your reviewed category details will not be saved.', expect.any(Array), expect.any(Object))
    await act(async () => { (Alert.alert as jest.Mock).mock.calls.at(-1)[2][0].onPress() })
    await create(form)
    await waitFor(() => expect(form.getByText(/^Your categories are up to date/)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', { name: 'Close' }))
    expect(Alert.alert).toHaveBeenLastCalledWith('Leave this form?', 'These details may already have been saved. Check your categories before you try again.', [expect.any(Object), expect.objectContaining({ text: 'Leave' })], expect.any(Object))
    client.clear()
  })

  it('does not wait for the connection before a second create', async () => {
    const { client, create, open } = await setup()
    const first = await open(<CategoryCreateRoute />)
    await create(first)
    await waitFor(() => expect(first.getByText(/^Your categories are up to date/)).toBeOnTheScreen())
    await first.unmount()

    onlineManager.setOnline(false)
    mockRead.mockRejectedValue(new ApiError('network'))
    const second = await open(<CategoryCreateRoute />)
    await create(second)
    await waitFor(() => expect(second.getByText(/^This was cancelled before it was sent\./)).toBeOnTheScreen())
    expect(second.getByRole('button', { name: 'Close' })).toBeEnabled()
    onlineManager.setOnline(true)
    await act(async () => { await Promise.resolve() })
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })
})
