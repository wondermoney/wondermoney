import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { householdKey } from '@/features/household/query-keys'
import { initMobileI18n } from '@/lib/i18n'

import { GoalsRoute } from './goals-route'
import { goalFixture } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockSave = jest.fn()
let mockHidden = false
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: (...args: unknown[]) => mockSave(...args),
}))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: mockHidden }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 7, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))

const household = (role: string) => ({ members: [{ appuserKey: 3, role }], viewerAppuserKey: 3 })
let balance: number
let client: QueryClient

beforeEach(() => {
  balance = 12.35
  mockHidden = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { gcTime: 0 } } })
  mockSave.mockResolvedValue(undefined)
  mockRead.mockImplementation(async ({ path }: { path: string }) => {
    const responses: Record<string, unknown> = {
      '/v1/goals?includeArchived=true': { goals: [{ ...goalFixture, type: 'save_up' }] },
      '/v1/account': { accounts: [], currencyCode: 'EUR' },
      '/v1/household': household('member'),
      '/v1/user/me/profile': { profile: { demo: false, reviewScope: 'a'.repeat(64) } },
      '/v1/goals/available-to-assign': { availableToAssign: balance, isComplete: true, unconvertedAccounts: 0 },
    }
    return responses[path]
  })
})

afterEach(() => { client.clear(); jest.restoreAllMocks(); jest.clearAllMocks() })

async function show(locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const element = () => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}><GoalsRoute /></I18nextProvider>
    </QueryClientProvider>
  )
  const view = await render(element())
  const press = async (name: string) => fireEvent.press(await view.findByRole('button', { name }))
  return { view, press, i18n, refresh: () => view.rerender(element()) }
}

it.each(['en', 'pt-PT', 'es', 'fr', 'it'])('cancels then confirms a single edited assignment in %s', async locale => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press, i18n } = await show(locale)
  const number = new Intl.NumberFormat(locale)
  await press(i18n.t('goals.contribution.review'))
  const amount = view.getByLabelText(i18n.t('goalDetail.reserve.amount'))
  expect(amount.props.value).toBe(number.format(12.35))
  await fireEvent.changeText(amount, number.format(9.5))
  await press(i18n.t('goalDetail.reserve.assign'))
  await act(async () => { alert.mock.calls[0][2]![0].onPress?.() })
  expect(mockWrite).not.toHaveBeenCalled()
  expect(mockSave).not.toHaveBeenCalled()
  mockWrite.mockImplementation(async (_endpoint, options) => { options.commit() })
  await press(i18n.t('goalDetail.reserve.assign'))
  const confirm = alert.mock.calls[1][2]![1]
  await act(async () => { confirm.onPress?.(); confirm.onPress?.() })
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockWrite).toHaveBeenCalledTimes(1)
  expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'POST', path: '/v1/goals/3/assign' })
  expect(mockWrite.mock.calls[0][1].body).toEqual({ amount: 9.5 })
  expect(view.queryByLabelText(i18n.t('goalDetail.reserve.amount'))).toBeNull()
  expect(view.getByText(/9[,.]50.*Emergency reserve/)).toBeOnTheScreen()
})

it('rejects a stale confirmation and offers the refreshed smaller amount', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press } = await show()
  await press('Review contribution')
  await press('Assign to goal')
  balance = 4.5
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  await waitFor(() => expect(view.queryByLabelText('Amount')).toBeNull())
  await press('Review contribution')
  expect(view.getByLabelText('Amount').props.value).toBe('4.5')
  expect(mockWrite).not.toHaveBeenCalled()
})

it('hides the suggestion in privacy mode and ignores a pending confirmation after losing access', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(jest.fn())
  const { view, press, refresh } = await show()
  await press('Review contribution')
  mockHidden = true
  await refresh()
  expect(view.queryByLabelText('Amount')).toBeNull()
  expect(view.queryByText('Review contribution')).toBeNull()
  mockHidden = false
  await refresh()
  await press('Review contribution')
  await press('Assign to goal')
  client.setQueryData(householdKey(7), household('viewer'))
  await waitFor(() => expect(view.queryByLabelText('Amount')).toBeNull())
  await act(async () => { alert.mock.calls[0][2]![1].onPress?.() })
  expect(mockWrite).not.toHaveBeenCalled()
})

it('stores only the scoped month dismissal and leaves the goal accessible', async () => {
  const { view, press } = await show()
  await press('Hide for this month')
  expect(mockSave.mock.calls[0]).toEqual([expect.stringMatching(/^goal-contribution\.a{64}\.\d{4}-\d{2}$/), expect.stringMatching(/^\d+$/)])
  expect(view.queryByText('Review contribution')).toBeNull()
  expect(view.getByRole('button', { name: /Emergency reserve/ })).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})

it('keeps an unavailable or legacy capacity out of the list without blocking ordinary goal details', async () => {
  const read = mockRead.getMockImplementation()!
  mockRead.mockImplementation(endpoint => endpoint.path === '/v1/goals/available-to-assign'
    ? Promise.resolve({ availableToAssign: 500 })
    : read(endpoint))
  const { view } = await show()
  await waitFor(() => expect(mockRead).toHaveBeenCalledWith(expect.objectContaining({ path: '/v1/goals/available-to-assign' })))
  expect(view.queryByText('Review contribution')).toBeNull()
  expect(view.getByRole('button', { name: /Emergency reserve/ })).toBeOnTheScreen()
  expect(mockWrite).not.toHaveBeenCalled()
})
