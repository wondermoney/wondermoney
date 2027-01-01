import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import type { WeekCommand, WeekEntry, WeekOverview } from '@wondermoney/shared/first-answer'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { createQueryClient } from '@/lib/query/query-client'

import { WeeklySummary } from './weekly-summary'

const mockRead = jest.fn()
const mockWrite = jest.fn()
let mockHidden = false
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 6, apiClient: { read: mockRead, write: mockWrite } } }),
}))
jest.mock('@/features/notifications/weekly-reminder', () => ({ WeeklyReminder: () => null }))
jest.mock('expo-router', () => ({
  useIsFocused: () => true,
  Redirect: () => {
    const { Text } = jest.requireActual('react-native')
    return <Text>Returned home</Text>
  },
}))
jest.mock('@/features/self/use-self-resource', () => ({
  useProfile: () => ({ data: { profile: { demo: false, reviewScope: 'member' } } }),
}))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
jest.mock('@/features/preferences/use-user-preferences', () => ({ useUserPreferences: () => ({ data: {} }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))

const entry: WeekEntry = { ref: 'a'.repeat(64), from: '2026-01-05', to: '2026-01-11', revision: 'r1', status: 'ready' }
const previous: WeekEntry = { ref: 'b'.repeat(64), from: '2025-12-29', to: '2026-01-04', revision: 'r0', status: 'finished' }
const ready: WeekOverview = { started: true, month: '2026-01', completed: 1, current: entry, history: [previous] }
const summary = {
  account: 'Everyday',
  from: entry.from,
  to: entry.to,
  total: 94,
  currency: 'EUR',
  count: 3,
  categories: [{ amount: 43, key: '1', name: 'Groceries', system: false, count: 1 }],
}

async function mount(
  reports = false,
  homeBlocked = false,
  client = new QueryClient(),
  linkedRef?: string,
  initial: WeekOverview = ready,
) {
  const i18n = await initMobileI18n('en')
  let data = initial
  mockRead.mockImplementation(async ({ path, schema }) =>
    schema.parse(
      path.endsWith(entry.ref)
        ? { entry, summary, comparison: { ...previous, difference: 12 } }
        : path.endsWith(previous.ref)
          ? { entry: previous }
          : data,
    ),
  )
  mockWrite.mockImplementation(async (endpoint, { body, commit }: { body: WeekCommand; commit: (next: WeekOverview) => void }) => {
    const current: WeekEntry = {
      ...entry,
      status: body.action === 'finish' ? 'finished' : body.action === 'skip' ? 'skipped' : 'ready',
      revision: 'r2',
    }
    data = {
      ...ready,
      current,
      completed: body.action === 'finish' ? 2 : 1,
      history: body.action === 'reopen' ? [previous] : [current, previous],
    }
    commit(endpoint.schema.parse(data))
  })
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <WeeklySummary linkedRef={linkedRef} reports={reports} homeBlocked={homeBlocked} />
      </I18nextProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  mockHidden = false
  jest.clearAllMocks()
})

test('opening and backing out changes nothing, then Finish updates the monthly count', async () => {
  const view = await mount()
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  expect(view.getByText(/more than/)).toBeOnTheScreen()
  await fireEvent.press(view.getByText('Back'))
  expect(mockWrite).not.toHaveBeenCalled()
  await fireEvent.press(view.getByText('Review my week'))
  await waitFor(() => expect(view.getByRole('button', { name: 'Finish review' })).toBeEnabled())
  await fireEvent.press(view.getByRole('button', { name: 'Finish review' }))
  await waitFor(() => expect(view.getByText(/2 reviews/)).toBeOnTheScreen())
  expect(mockWrite.mock.calls[0][1].body).toEqual({ action: 'finish', revision: 'r1' })
})

test('a skip preserves the previous count and is reversible', async () => {
  const view = await mount()
  await fireEvent.press(await view.findByText('Skip this week'))
  await view.findByText('Reopen this week')
  expect(view.getByText(/1 review/)).toBeOnTheScreen()
  await fireEvent.press(view.getByText('Reopen this week'))
  await view.findByText('Review my week')
  expect(mockWrite.mock.calls[1][1].body).toEqual({ action: 'reopen', revision: 'r2' })
})

test('hidden amounts prevent loading or finishing a financial summary', async () => {
  mockHidden = true
  const view = await mount()
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText(/Show amounts/)
  expect(view.queryByText('Finish review')).toBeNull()
  expect(mockRead).toHaveBeenCalledTimes(1)
})

test('revoked access hides an open summary on the next refresh', async () => {
  const client = new QueryClient()
  const view = await mount(false, false, client)
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  mockRead.mockRejectedValueOnce(new ApiError('http', 404))
  await client.invalidateQueries({ predicate: query => query.queryKey.at(-1) === 'list' })
  await waitFor(() => expect(view.queryByText('Groceries')).toBeNull())
  expect(view.queryByText('Finish review')).toBeNull()
})
const only = (part: string) => ({ predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey.includes(part) })

test('an open week stays when the server cannot be reached, with one message', async () => {
  const client = new QueryClient()
  const view = await mount(false, false, client)
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  mockRead.mockRejectedValue(new ApiError('network'))
  await client.invalidateQueries({ predicate: () => true })
  await waitFor(() => expect(view.getAllByRole('alert')).toHaveLength(1))
  expect(view.getByText('Groceries')).toBeOnTheScreen()
  expect(view.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  expect(view.getByRole('button', { name: 'Finish review' })).toBeDisabled()
})

test.each([500, 503])('an open week stays after a %i on its numbers alone', async status => {
  const client = new QueryClient()
  const view = await mount(false, false, client)
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  mockRead.mockRejectedValueOnce(new ApiError('http', status))
  await client.invalidateQueries(only('detail'))
  expect(await view.findByRole('alert')).toBeOnTheScreen()
  expect(view.getByText('Groceries')).toBeOnTheScreen()
})

test.each([401, 403, 404])('the numbers go after a %i', async status => {
  const client = new QueryClient()
  const view = await mount(false, false, client)
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  mockRead.mockRejectedValueOnce(new ApiError('http', status))
  await client.invalidateQueries(only('detail'))
  await waitFor(() => expect(view.queryByText('Groceries')).toBeNull())
  expect(view.queryByText('Finish review')).toBeNull()
  expect(view.getAllByRole('alert')).toHaveLength(1)
})

test.each(['list', 'detail'])('what a 403 on the %s took away does not come back with a network error', async part => {
  const client = createQueryClient()
  const view = await mount(false, false, client)
  await fireEvent.press(await view.findByText('Review my week'))
  await view.findByText('Groceries')
  mockRead.mockRejectedValueOnce(new ApiError('http', 403))
  await client.invalidateQueries(only(part))
  await waitFor(() => expect(view.queryByText('Groceries')).toBeNull())
  mockRead.mockRejectedValue(new ApiError('network'))
  await act(async () => { await client.invalidateQueries({ predicate: () => true }); await new Promise(done => setTimeout(done, 20)) })
  expect(view.queryByText('Groceries')).toBeNull()
  client.clear()
})

test('a week opened from a reminder stays when the server cannot be reached', async () => {
  const client = new QueryClient()
  const view = await mount(false, false, client, entry.ref)
  await view.findByText('Groceries')
  mockRead.mockRejectedValue(new ApiError('network'))
  await client.invalidateQueries({ predicate: () => true })
  expect(await view.findByRole('alert')).toBeOnTheScreen()
  expect(view.queryByText('Returned home')).toBeNull()
  expect(view.getByText('Groceries')).toBeOnTheScreen()
})

test('Reports keeps a historical completion even after its data is gone', async () => {
  const view = await mount(true)
  await fireEvent.press(await view.findByText(/Dec 29/))
  await view.findByText(/no longer available/)
  expect(view.queryByText('Finish review')).toBeNull()
})

test('a blocked Home invitation stays hidden while Reports remains available', async () => {
  const home = await mount(false, true)
  await waitFor(() => expect(mockRead).toHaveBeenCalled())
  expect(home.queryByText('Review my week')).toBeNull()
  home.unmount()
  const reports = await mount(true, true)
  expect(await reports.findByText('Review my week')).toBeTruthy()
})

test('a tapped current reminder opens the summary without a write', async () => {
  const view = await mount(false, false, new QueryClient(), entry.ref)
  expect(await view.findByText('Groceries')).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})

test('a late tap after web completion stays read-only even with an older breakdown', async () => {
  const finished: WeekEntry = { ...entry, status: 'finished', revision: 'r2' }
  const view = await mount(false, false, new QueryClient(), entry.ref, {
    ...ready,
    completed: 2,
    current: finished,
    history: [finished, previous],
  })
  await view.findByText('Groceries')
  expect(view.queryByText('Finish review')).toBeNull()
  await fireEvent.press(view.getByText('Close summary'))
  expect(await view.findByText('You’re caught up.')).toBeOnTheScreen()
  expect(view.getByText(/2 reviews/)).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})

test('old and foreign reminders go Home without fetching a breakdown', async () => {
  const view = await mount(false, false, new QueryClient(), previous.ref)
  expect(await view.findByText('Returned home')).toBeOnTheScreen()
  expect(mockRead).toHaveBeenCalledTimes(1)
  expect(mockWrite).not.toHaveBeenCalled()
})

test('a skipped reminder stays skipped until explicit reopening', async () => {
  const view = await mount(false, false, new QueryClient(), entry.ref, { ...ready, current: { ...entry, status: 'skipped' } })
  expect(await view.findByText('Reopen this week')).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})

test('the Home switch keeps Reports and reminder links available', async () => {
  const overview = { ...ready, started: false, current: undefined, reportsCurrent: entry }
  const client = new QueryClient()
  const home = await mount(false, false, client, undefined, overview)
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(home.queryByText('Review my week')).toBeNull()
  home.unmount()
  const reports = await mount(true, false, new QueryClient(), undefined, overview)
  expect(await reports.findByText('Review my week')).toBeTruthy()
  reports.unmount()
  const linked = await mount(false, false, new QueryClient(), entry.ref, overview)
  expect(await linked.findByText('Groceries')).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})
