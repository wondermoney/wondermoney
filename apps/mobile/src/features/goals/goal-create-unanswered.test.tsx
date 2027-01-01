import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { GoalCreateRoute } from './goal-create-route'
import { GoalsRoute } from './goals-route'
import { archivedGoalsKey, goalCreateUnknownKey } from './query-keys'
import { goalFixture } from './test-fixtures'

const before = { goals: [{ ...goalFixture, goalKey: 3, name: 'Vacation' }] }
const arrived = { goals: [...before.goals, { ...goalFixture, goalKey: 4, name: 'Reserve' }] }
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockPush = jest.fn()
const mockReplace = jest.fn()
const mockBlockAccess = jest.fn()

const mockUseEffect = useEffect
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => mockUseEffect(effect, [effect]), usePreventRemove: () => jest.fn(), useRouter: () => ({ push: mockPush, replace: mockReplace }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ roleKnown: true, readOnly: false, refetch: async () => undefined }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { currencyCode: 'EUR' }, refetch: jest.fn() }) }))
jest.mock('./goal-contribution', () => ({ GoalContribution: () => null }))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const value = { runtime: { epochId: 3, apiClient: { read: (endpoint: unknown) => mockRead(endpoint), write: (...args: unknown[]) => mockWrite(...args) } }, blockAccess: (reason: string) => mockBlockAccess(reason), signOut: jest.fn() }
  return { useProductRuntime: () => value }
})

const ANOTHER = { name: 'Create another goal' }
const MAY_EXIST = 'The goal may have been created'
const ARRIVED = /^This goal wasn't sent\. One with the same name/

const setup = async () => {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false, gcTime: 0 } } })
  const show = (page: 'form' | 'list') => render(<I18nextProvider i18n={i18n}><QueryClientProvider client={client}>{page === 'form' ? <GoalCreateRoute /> : <GoalsRoute />}</QueryClientProvider></I18nextProvider>)
  const create = async (view: Awaited<ReturnType<typeof show>>, name: string) => {
    await fireEvent.changeText(view.getByLabelText('Goal name'), name)
    await fireEvent.changeText(view.getByLabelText('Target amount'), '500')
    await fireEvent.press(view.getByRole('button', { name: 'Review goal' }))
    await fireEvent.press(view.getByRole('button', { name: 'Confirm and create' }))
  }
  /** Opens the form on the one without an answer and goes on to another, for which everything is still filled in. */
  const another = async () => {
    const form = await show('form')
    await waitFor(() => expect(form.getByRole('button', ANOTHER)).toBeOnTheScreen())
    await fireEvent.press(form.getByRole('button', ANOTHER))
    expect(form.getByLabelText('Goal name').props.value).toBe('Reserve')
    expect(form.getByLabelText('Target amount').props.value).toBe('500')
    return form
  }
  /** Loses the answer to the first "Reserve", and closes the form. */
  const loseFirst = async () => {
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    const view = await show('form')
    await create(view, 'Reserve')
    await waitFor(() => expect(view.getByText(/^Your goals (are up to date|could not be refreshed)/)).toBeOnTheScreen())
    expect(view.getByText(MAY_EXIST)).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Confirm and create' })).not.toBeOnTheScreen()
    await view.unmount()
  }
  return { another, client, create, loseFirst, show }
}

describe('creating a goal after one without an answer', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRead.mockReset().mockResolvedValue(before)
    mockWrite.mockReset().mockResolvedValue({ goalId: 9 })
  })

  it('can be done once the goals have been read, without signing in again', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    await create(await another(), 'Reserve')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // Nothing was found, so it is the same save: the API makes it once, whichever request arrives.
    expect(mockWrite.mock.calls[0][1].requestKey).toEqual(expect.any(String))
    expect(mockWrite.mock.calls[1][1].requestKey).toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('stays blocked, on the form and on the Goals page, while the goals cannot be read', async () => {
    const { client, loseFirst, show } = await setup()
    client.setQueryData(archivedGoalsKey(3), before)
    mockRead.mockRejectedValue(new ApiError('network'))
    await loseFirst()
    const form = await show('form')
    await waitFor(() => expect(form.getByText(/^Your goals could not be refreshed/)).toBeOnTheScreen())
    expect(form.queryByLabelText('Goal name')).not.toBeOnTheScreen()
    expect(form.queryByRole('button', ANOTHER)).toBeNull()
    await form.unmount()
    const page = await show('list')
    await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(3))
    expect(page.getByRole('button', { name: 'Create goal' })).toBeDisabled()
    expect(page.getByText(/After that you can create another one$/)).toBeOnTheScreen()
    client.clear()
  })

  it('can be opened from the Goals page once that has read the goals, and shows the one without an answer again', async () => {
    const { another, client, loseFirst, show } = await setup()
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await loseFirst()
    const page = await show('list')
    await waitFor(() => expect(page.getByRole('button', { name: 'Create goal' })).toBeEnabled())
    expect(page.getByText(/^Your goals are up to date/)).toBeOnTheScreen()
    await fireEvent.press(page.getByRole('button', { name: 'Create goal' }))
    expect(mockPush).toHaveBeenCalledWith('/goals/create')
    await page.unmount()
    await another()
    client.clear()
  })

  it('is lifted on a Goals page that stayed open, as soon as its list is read some other way', async () => {
    const { client, loseFirst, show } = await setup()
    client.setQueryData(archivedGoalsKey(3), before)
    const page = await show('list')
    mockRead.mockRejectedValue(new ApiError('network'))
    await loseFirst()
    await waitFor(() => expect(page.getByRole('button', { name: 'Create goal' })).toBeDisabled())
    mockRead.mockResolvedValue(before)
    await act(async () => { await client.refetchQueries({ queryKey: archivedGoalsKey(3), exact: true }) })
    await waitFor(() => expect(page.getByRole('button', { name: 'Create goal' })).toBeEnabled())
    client.clear()
  })

  it('sends nothing when one with the same name has appeared, says so, and sends it when asked again', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    const form = await another()
    mockRead.mockResolvedValue(arrived)
    await create(form, 'Reserve')
    await waitFor(() => expect(form.getByText(ARRIVED)).toBeOnTheScreen())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(archivedGoalsKey(3))).toEqual(arrived)
    expect(form.queryByRole('button', { name: 'Confirm and create' })).not.toBeOnTheScreen()
    expect(form.getByRole('button', { name: 'Return to Goals' })).toBeOnTheScreen()
    expect(form.getByText('If you send the same one again, you may have it twice')).toBeOnTheScreen()
    await fireEvent.press(form.getByRole('button', { name: 'Edit details' }))
    await create(form, 'Reserve')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    // The first one is there, so this is another one.
    expect(mockWrite.mock.calls[1][1].requestKey).not.toBe(mockWrite.mock.calls[0][1].requestKey)
    client.clear()
  })

  it('sends nothing, and can be confirmed again, when the goals cannot be read before the second one', async () => {
    const { another, client, create, loseFirst } = await setup()
    await loseFirst()
    const form = await another()
    mockRead.mockRejectedValueOnce(new ApiError('network'))
    await create(form, 'Reserve')
    await waitFor(() => expect(form.getByText("This goal wasn't sent. You can try again")).toBeOnTheScreen())
    await waitFor(() => expect(form.getByRole('button', { name: 'Confirm and create' })).toBeEnabled())
    expect(mockWrite).toHaveBeenCalledTimes(1)
    await fireEvent.press(form.getByRole('button', { name: 'Confirm and create' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    client.clear()
  })

  it('shows the one without an answer again when the form was closed before the goals were read', async () => {
    const { another, client, create, show } = await setup()
    let answer: (goals: typeof arrived) => void = () => undefined
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
    const closed = await show('form')
    await create(closed, 'Reserve')
    await waitFor(() => expect(closed.getByText('Refreshing your goals…')).toBeOnTheScreen())
    expect(closed.queryByRole('button', ANOTHER)).toBeNull()
    await closed.unmount()
    mockRead.mockResolvedValue(arrived)
    await act(async () => { answer(arrived) })
    const form = await show('form')
    expect(form.getByText(MAY_EXIST)).toBeOnTheScreen()
    await form.unmount()
    await another()
    expect(mockWrite).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('shows the one without an answer when another is confirmed before the page has heard of it', async () => {
    const { client, show } = await setup()
    const form = await show('form')
    await fireEvent.changeText(form.getByLabelText('Goal name'), 'Bicycle')
    await fireEvent.changeText(form.getByLabelText('Target amount'), '900')
    await fireEvent.press(form.getByRole('button', { name: 'Review goal' }))
    const confirm = form.getByRole('button', { name: 'Confirm and create' })
    // The page is told of this a moment later.
    client.setQueryData(goalCreateUnknownKey(3), { id: -1, payload: { name: 'Reserve', targetAmount: 500 }, reviewed: false })
    await fireEvent.press(confirm)
    await waitFor(() => expect(form.getByLabelText('Goal name: Reserve')).toBeOnTheScreen())
    expect(form.getByText(MAY_EXIST)).toBeOnTheScreen()
    expect(mockWrite).not.toHaveBeenCalled()
    client.clear()
  })

  it('shows the one without an answer when that is only known after the form was opened again, and keeps the second one', async () => {
    const { client, create, show } = await setup()
    let lose: (error: Error) => void = () => undefined
    mockWrite.mockImplementationOnce(() => new Promise((_, reject) => { lose = reject }))
    const closed = await show('form')
    await create(closed, 'Reserve')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    await closed.unmount()
    const form = await show('form')
    await fireEvent.changeText(form.getByLabelText('Goal name'), 'Bicycle')
    await fireEvent.changeText(form.getByLabelText('Target amount'), '900')
    await fireEvent.press(form.getByRole('button', { name: 'Review goal' }))
    await act(async () => { lose(new ApiError('network')) })
    await fireEvent.press(form.getByRole('button', { name: 'Confirm and create' }))
    await waitFor(() => expect(form.getByText(MAY_EXIST)).toBeOnTheScreen())
    expect(form.getByLabelText('Goal name: Reserve')).toBeOnTheScreen()
    await fireEvent.press(await form.findByRole('button', ANOTHER))
    expect(form.getByLabelText('Goal name').props.value).toBe('Bicycle')
    await fireEvent.press(form.getByRole('button', { name: 'Review goal' }))
    await fireEvent.press(form.getByRole('button', { name: 'Confirm and create' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(2))
    expect(mockWrite.mock.calls[1][1].body).toMatchObject({ name: 'Bicycle', targetAmount: 900 })
    client.clear()
  })

  it('still locks the Goals page when that was closed before the goals were read', async () => {
    const { client, loseFirst, show } = await setup()
    client.setQueryData(archivedGoalsKey(3), before)
    mockRead.mockRejectedValue(new ApiError('network'))
    await loseFirst()
    let answer: (goals: typeof arrived) => void = () => undefined
    mockRead.mockReset().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve })).mockRejectedValue(new ApiError('network'))
    const closed = await show('list')
    await waitFor(() => expect(mockRead).toHaveBeenCalled())
    await closed.unmount()
    await act(async () => { answer(arrived) })
    const page = await show('list')
    expect(page.getByRole('button', { name: 'Create goal' })).toBeDisabled()
    client.clear()
  })

  it('keeps the list of the Goals page when the slower read of the form is answered with an older one', async () => {
    const { client, create, show } = await setup()
    client.setQueryData(archivedGoalsKey(3), before)
    await show('list')
    let answerForm: (goals: typeof before) => void = () => undefined
    mockWrite.mockRejectedValueOnce(new ApiError('network'))
    mockRead.mockImplementationOnce(() => new Promise((resolve) => { answerForm = resolve })).mockResolvedValue(arrived)
    const form = await show('form')
    await create(form, 'Reserve')
    await waitFor(() => expect(client.getQueryData(archivedGoalsKey(3))).toEqual(arrived))
    await act(async () => { answerForm(before) })
    await waitFor(() => expect(form.getByText(/^Your goals are up to date/)).toBeOnTheScreen())
    expect(client.getQueryData(archivedGoalsKey(3))).toEqual(arrived)
    client.clear()
  })

  it('asks for the second factor when reading the goals needs it', async () => {
    const { client, loseFirst } = await setup()
    mockRead.mockRejectedValue(new ApiError('mfa-required'))
    await loseFirst()
    expect(mockBlockAccess).toHaveBeenCalledWith('mfa-required')
    client.clear()
  })

  it('does not read the goals first when nothing was lost', async () => {
    const { client, create, show } = await setup()
    mockRead.mockRejectedValue(new ApiError('network'))
    await create(await show('form'), 'Reserve')
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
    expect(mockRead.mock.calls.filter(([endpoint]) => String(endpoint.path).startsWith('/v1/goals?') || endpoint.path === '/v1/goals')).toHaveLength(0)
    client.clear()
  })
})
