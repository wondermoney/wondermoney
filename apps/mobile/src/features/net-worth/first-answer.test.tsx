import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import type { AnswerCommand, AnswerReport, HomeProgress } from '@wondermoney/shared/first-answer'
import { I18nextProvider } from 'react-i18next'
import { AppState } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { FirstAnswer } from './first-answer'

const mockRead = jest.fn()
const mockWrite = jest.fn()
let mockHidden = false
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 6, apiClient: { read: mockRead, write: mockWrite } } }),
}))
jest.mock('expo-router', () => ({ useIsFocused: () => true }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => ({ data: { profile: { demo: false, reviewScope: 'member' } } }) }))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))

const initial = AppState.currentState
afterEach(() => {
  AppState.currentState = initial
  mockHidden = false
  jest.clearAllMocks()
})

async function mount(report?: AnswerReport, settings = false, onShown?: (shown: boolean) => void, failing = false, client = new QueryClient()) {
  AppState.currentState = 'active'
  const i18n = await initMobileI18n('en')
  const summary = {
    total: 42, count: 1, currency: 'EUR', account: 'Everyday', from: '2026-07-01', to: '2026-07-12',
    categories: [{ key: '1', name: 'Groceries', amount: 42, count: 1, system: false }],
  }
  let data: HomeProgress = { state: 'ready', revision: 'v1', summary }
  mockRead.mockImplementation(async ({ path, schema }) => schema.parse(!path.includes('category=1') ? data : {
    ...data, summary: { ...summary, payments: [{ amount: 42, date: '2026-07-08', name: 'Market Hall' }] },
  }))
  if (failing) mockRead.mockRejectedValue(new Error('offline'))
  mockWrite.mockImplementation(async (_, { body, commit }: { body: AnswerCommand; commit: (next: HomeProgress) => void }) => {
    data = body.action === 'seen' ? { ...data, state: 'answered', revision: 'v2' } : { state: 'closed', revision: 'v3' }
    commit(data)
  })
  return render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><FirstAnswer report={report} settings={settings} onShown={onShown} /></I18nextProvider></QueryClientProvider>)
}

test('showing the answer earns step three, then the member can inspect the category and finish', async () => {
  const view = await mount()
  expect(await view.findByText('2/3')).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
  await fireEvent.press(view.getByRole('button', { name: 'See my spending' }))
  expect(await view.findByText('3/3')).toBeOnTheScreen()
  // Other setup may be unfinished beside it, so the card speaks for spending only.
  expect(view.getByText('Spending setup complete')).toBeOnTheScreen()
  await fireEvent.press(view.getByText('Groceries'))
  expect(await view.findByText('Market Hall')).toBeOnTheScreen()
  await fireEvent.press(view.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(view.queryByText('3/3')).toBeNull())
  expect(mockWrite.mock.calls.map(([, options]) => options.body)).toEqual([
    { action: 'seen', revision: 'v1' }, { action: 'close', revision: 'v2' },
  ])
})

test('Home learns when the card shows its steps and when Done puts it away', async () => {
  const shown = jest.fn()
  const view = await mount(undefined, false, shown)
  await fireEvent.press(await view.findByRole('button', { name: 'See my spending' }))
  expect(await view.findByText('3/3')).toBeOnTheScreen()
  expect(shown.mock.calls).toEqual([[true]])
  await fireEvent.press(view.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(view.queryByText('3/3')).toBeNull())
  expect(shown.mock.calls).toEqual([[true], [false]])
})

test('hidden amounts withhold the breakdown and do not earn completion', async () => {
  mockHidden = true
  const view = await mount()
  expect(await view.findByText('2/3')).toBeOnTheScreen()
  expect(view.queryByText(/Everyday|Groceries|See my spending/)).toBeNull()
  expect(mockWrite).not.toHaveBeenCalled()
})

test('a report open on the phone can earn the last step without mounting another card', async () => {
  const view = await mount({ month: '2026-07', through: '2026-07-31', total: 42, currency: 'EUR' })
  await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
  expect(mockWrite.mock.calls[0][1].body).toEqual({ action: 'seen', revision: 'v1', month: '2026-07' })
  expect(view.queryByText('2/3')).toBeNull()
})

test('settings explain how to start without recording a report view', async () => {
  const view = await mount(undefined, true)
  expect(await view.findByText(/latest month with spending in Reports/)).toBeOnTheScreen()
  // The group runs to the screen's edges, so the text brings the margin of the rows above it.
  expect(view.getByText(/each full week with spending/)).toHaveStyle({ paddingHorizontal: themeTokens.layout.fieldInset })
  expect(mockWrite).not.toHaveBeenCalled()
})

test('a settings switch that did not load says so inside the margin', async () => {
  const view = await mount(undefined, true, undefined, true)
  const message = await view.findByRole('alert')
  expect(message.parent).toHaveStyle({ paddingHorizontal: themeTokens.layout.fieldInset })
})

test('the card stays when the server cannot be reached, and goes when access ended', async () => {
  const client = new QueryClient()
  const view = await mount(undefined, false, undefined, false, client)
  await fireEvent.press(await view.findByRole('button', { name: 'See my spending' }))
  await view.findByText('3/3')
  mockRead.mockRejectedValueOnce(new ApiError('network'))
  await client.invalidateQueries({ predicate: () => true })
  expect(await view.findByRole('alert')).toBeOnTheScreen()
  expect(view.getByText('Groceries')).toBeOnTheScreen()
  mockRead.mockRejectedValueOnce(new ApiError('http', 403))
  await client.invalidateQueries({ predicate: () => true })
  await waitFor(() => expect(view.queryByText('Groceries')).toBeNull())
})
