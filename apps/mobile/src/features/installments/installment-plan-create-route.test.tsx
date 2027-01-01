import { act, fireEvent, render } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { InstallmentPlanCreateRoute } from './installment-plan-create-route'
import type { InstallmentPlanCreateScreenProps } from './installment-plan-create-screen'
import { planDetailFixture, suggestionFixture } from './test-fixtures'

const mockReplace = jest.fn()
const mockGoBack = jest.fn()
const mockCreate = jest.fn()
const mockUseAccount = jest.fn()
const mockUseSuggestions = jest.fn()
let mockParams: { accountId?: string; suggestion?: string } = {}
let captured: InstallmentPlanCreateScreenProps | null = null

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ replace: mockReplace, back: () => mockGoBack(), canGoBack: () => true }),
}))
jest.mock('@/features/accounts/use-account', () => ({
  useAccount: () => mockUseAccount(),
}))
jest.mock('./use-installment-plans', () => ({ useInstallmentSuggestions: (...args: unknown[]) => mockUseSuggestions(...args) }))
jest.mock('./use-installment-plan-mutations', () => ({
  ...jest.requireActual('./use-installment-plan-mutations'),
  useCreateInstallmentPlan: () => ({ mutateAsync: mockCreate, isPending: false }),
}))
jest.mock('./installment-plan-create-screen', () => ({
  InstallmentPlanCreateScreen: (props: InstallmentPlanCreateScreenProps) => {
    const Native = jest.requireActual<typeof import('react-native')>('react-native')
    captured = props
    return <Native.Text>{props.draft ? `draft ${props.draft.description}` : 'blank'}</Native.Text>
  },
}))

describe('InstallmentPlanCreateRoute', () => {
  beforeEach(() => {
    mockParams = { accountId: '7' }
    mockReplace.mockReset()
    mockGoBack.mockReset()
    mockCreate.mockReset()
    mockUseAccount.mockReset().mockReturnValue({ isLoading: false, data: { account: { currencyKey: { code: 'EUR' } } } })
    mockUseSuggestions.mockReset()
    mockUseSuggestions.mockReturnValue({ isLoading: false, data: { suggestions: [suggestionFixture] } })
    captured = null
  })

  it('asks before it closes a changed form and not an untouched one', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const untouched = await render(<InstallmentPlanCreateRoute />)
    await act(async () => captured?.onClose())
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    await untouched.unmount()

    await render(<InstallmentPlanCreateRoute />)
    await act(async () => captured?.onDirtyChange?.(true))
    await act(async () => captured?.onClose())
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockGoBack).toHaveBeenCalledTimes(1)
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockGoBack).toHaveBeenCalledTimes(2)
    alert.mockRestore()
  })

  it('opens blank for a plan typed in and does not load suggestions', async () => {
    const view = await render(<InstallmentPlanCreateRoute />)
    expect(view.getByText('blank')).toBeOnTheScreen()
    expect(mockUseSuggestions).toHaveBeenCalledWith(7, false)
    expect(captured).toMatchObject({ accountId: 7, currency: 'EUR', suggestionUnavailable: false })
  })

  it('accepts a suggestion only on submit, with its links, then opens the new plan', async () => {
    mockParams = { accountId: '7', suggestion: suggestionFixture.key }
    mockCreate.mockResolvedValue({ installmentPlan: { ...planDetailFixture, installmentPlanKey: 12 } })
    const view = await render(<InstallmentPlanCreateRoute />)
    expect(view.getByText('draft Phone shop')).toBeOnTheScreen()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(captured?.draft?.links).toEqual([{ transactionKey: 901, installmentNumber: 1 }, { transactionKey: 902, installmentNumber: 2 }])
    const payload = { accountKey: 7, description: 'Phone shop', purchaseDate: '2026-09-15', totalAmount: 300, installmentCount: 6, links: captured!.draft!.links }
    await captured?.onSubmit(payload)
    expect(mockCreate).toHaveBeenCalledWith(payload)
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/accounts/[accountId]/installments/[planId]', params: { accountId: '7', planId: '12' } })
  })

  it('says when the suggestion is gone and keeps the form usable', async () => {
    mockParams = { accountId: '7', suggestion: 'gone' }
    const view = await render(<InstallmentPlanCreateRoute />)
    expect(view.getByText('blank')).toBeOnTheScreen()
    expect(captured?.suggestionUnavailable).toBe(true)
  })

  it('retries a failed suggestion read before opening a plan editor', async () => {
    mockParams = { accountId: '7', suggestion: suggestionFixture.key }
    const refetch = jest.fn().mockResolvedValue(undefined)
    mockUseSuggestions.mockReturnValue({ isLoading: false, isError: true, refetch })
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><InstallmentPlanCreateRoute /></I18nextProvider>)
    expect(view.queryByText('blank')).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('does not open a plan editor for a missing account even if suggestions are cached', async () => {
    mockParams = { accountId: '7', suggestion: suggestionFixture.key }
    mockUseAccount.mockReturnValue({ isLoading: false, isNotFound: true })
    const i18n = await initMobileI18n('en')
    const view = await render(<I18nextProvider i18n={i18n}><InstallmentPlanCreateRoute /></I18nextProvider>)
    expect(view.getByText('Account not found')).toBeOnTheScreen()
    expect(captured).toBeNull()
  })

  it('stays on the form with the reason when the API refuses the plan', async () => {
    mockCreate.mockRejectedValue(new ApiError('http', 409))
    const view = await render(<InstallmentPlanCreateRoute />)
    await captured?.onSubmit({ accountKey: 7, description: 'Phone shop', purchaseDate: '2026-09-15', totalAmount: 300, installmentCount: 6 })
    await view.rerender(<InstallmentPlanCreateRoute />)
    expect(captured?.failure).toBe('conflict')
    expect(mockReplace).not.toHaveBeenCalled()
  })
})
