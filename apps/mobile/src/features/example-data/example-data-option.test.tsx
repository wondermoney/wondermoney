import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import { ExampleDataOption } from './example-data-option'
import { endExampleVisit } from './example-visit'

const mockPush = jest.fn()
const mockRead = jest.fn()
let mockFeatures: { exampleData?: boolean } | null = null
let mockRuntime: unknown
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime }) }))
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { exampleData?: boolean }) => boolean | undefined) => (mockFeatures ? select(mockFeatures) === true : false),
}))
jest.mock('@/lib/telemetry/analytics', () => ({
  ...jest.requireActual<typeof import('@/lib/telemetry/analytics')>('@/lib/telemetry/analytics'),
  captureAnalyticsEvent: jest.fn(),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockFeatures = { exampleData: true }
  mockRuntime = { epochId: 7, apiClient: { read: mockRead } }
  mockRead.mockResolvedValue({ accounts: [] })
})
afterEach(() => endExampleVisit())

async function renderOption(source: 'first_run' | 'home' = 'home') {
  const i18n = await initMobileI18n('en')
  const view = await render(
    <QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}><ExampleDataOption source={source} /></I18nextProvider></QueryClientProvider>,
  )
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  return view
}

it.each(['first_run', 'home'] as const)('opens the example from %s, counted once with where it was opened', async (source) => {
  const view = await renderOption(source)
  expect(await view.findByText('A made-up household, only to look at.')).toBeOnTheScreen()
  const option = view.getByRole('button', { name: 'Look around with example data' })

  await fireEvent.press(option)
  // A second press before the screen covers the option.
  await fireEvent.press(option)

  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith('/example')
  expect(captureAnalyticsEvent).toHaveBeenCalledTimes(1)
  expect(captureAnalyticsEvent).toHaveBeenCalledWith('example_data_opened', { source })
})

it.each([
  ['the server has not answered yet, or cannot be asked', () => { mockFeatures = null }],
  ['the server is older than the example', () => { mockFeatures = {} }],
  ['the server has no demo household', () => { mockFeatures = { exampleData: false } }],
  ['the household has an account', () => { mockRead.mockResolvedValue({ accounts: [{ accountKey: 1 }] }) }],
  ['the accounts have not loaded', () => { mockRead.mockReturnValue(new Promise(() => undefined)) }],
  ['the accounts did not load', () => { mockRead.mockRejectedValue(new Error('offline')) }],
  ['nobody is signed in', () => { mockRuntime = null }],
])('is not there when %s', async (_when, arrange) => {
  arrange()
  const view = await renderOption()
  expect(view.toJSON()).toBeNull()
})
