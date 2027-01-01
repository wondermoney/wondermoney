import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { type ApiClient, createApiClient, type HttpRequest, type HttpResponse } from '@/lib/api/client'
import { REQUEST_LIMIT_MS } from '@/lib/api/request-limits'
import { createSessionOperationScope } from '@/lib/auth/session-operation-scope'
import { initMobileI18n } from '@/lib/i18n'

import { LoanCreateRoute } from './loan-create-route'
import { loanFixture } from './test-fixtures'

const mockReplace = jest.fn()
let mockApiClient: ApiClient
jest.mock('expo-router', () => ({ usePreventRemove: () => jest.fn(), useRouter: () => ({ replace: mockReplace }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 8, apiClient: mockApiClient }, blockAccess: jest.fn() }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { currencyCode: 'EUR' } }) }))
jest.mock('@/features/manual-assets/use-manual-assets', () => ({ useManualAssets: () => ({ data: undefined }) }))
jest.mock('./use-loan-currencies', () => ({ useLoanCurrencies: () => ({ data: { currencies: [{ currencyKey: 1, code: 'EUR', description: 'Euro' }] }, isLoading: false }) }))

const FIXTURE_LOAN = { ...loanFixture, name: 'Car loan', type: 'PERSONAL_LOAN' }

describe('adding a loan the server never answers', () => {
  beforeEach(() => { jest.useFakeTimers(); mockReplace.mockReset() })
  afterEach(() => jest.useRealTimers())

  it('opens the form again with what was typed, and takes no second loan before the list was read', async () => {
    const request = jest.fn((sent: HttpRequest): Promise<HttpResponse> => sent.method === 'POST'
      ? new Promise(() => undefined)
      : Promise.resolve({ status: 200, body: { loans: [FIXTURE_LOAN] } }))
    mockApiClient = createApiClient({
      transport: { request },
      operationScope: createSessionOperationScope(),
      authRecovery: {
        getTokenSnapshot: async () => ({ status: 'available', snapshot: { accessToken: 'token', tokenGeneration: 0 } }),
        refreshAfterUnauthorized: async () => ({ status: 'unavailable' }),
        recoverTrustedUnauthorized: async () => ({ status: 'auth-session' }),
      },
    })
    const posts = () => request.mock.calls.filter(([sent]) => sent.method === 'POST')
    const i18n = await initMobileI18n('en')
    const client = new QueryClient({ defaultOptions: { mutations: { gcTime: 0 } } })
    const view = await render(<QueryClientProvider client={client}><I18nextProvider i18n={i18n}><LoanCreateRoute /></I18nextProvider></QueryClientProvider>)
    const save = () => view.getByRole('button', { name: /^(Add|Save|Create|Adding|Saving|Creating)/ })
    await fireEvent.changeText(view.getByLabelText(i18n.t('loanCreate.principal')), '9000')
    await fireEvent.changeText(view.getByLabelText(i18n.t('loanCreate.name')), 'Car loan')
    await act(async () => { fireEvent.press(save()); await jest.advanceTimersByTimeAsync(1) })
    expect(save().props.accessibilityState).toMatchObject({ busy: true, disabled: true })

    await act(async () => { await jest.advanceTimersByTimeAsync(REQUEST_LIMIT_MS) })
    expect(view.getByText("We couldn't confirm the save")).toBeOnTheScreen()
    // Not "could not be created": it may have been.
    expect(view.queryByText(i18n.t('loanCreate.failures.general'))).toBeNull()
    expect(view.getByLabelText(i18n.t('loanCreate.name')).props.value).toBe('Car loan')
    expect(save().props.accessibilityState).toMatchObject({ busy: false, disabled: true })
    await act(async () => { fireEvent.press(save()) })
    expect(posts()).toHaveLength(1)

    await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Check now' })); await jest.advanceTimersByTimeAsync(1) })
    expect(view.getByText("It's already there")).toBeOnTheScreen()
    expect(save().props.accessibilityState).toMatchObject({ disabled: false })
    expect(posts()).toHaveLength(1)
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
