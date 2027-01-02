import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { BudgetIncomeRoute } from './budget-income-route'
import { budgetFixture as mockBudget } from './test-fixtures'

const mockBack = jest.fn()
const mockWrite = jest.fn()
let mockPending = false
let mockRemovalBlocked = false
let mockParams: Record<string, string> = {}

// As expo-router does, leaving is dropped while the guard is on.
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  usePreventRemove: (active: boolean) => {
    mockRemovalBlocked = active
    return () => { mockRemovalBlocked = false }
  },
  useRouter: () => ({ canGoBack: () => true, back: () => { if (!mockRemovalBlocked) mockBack() }, replace: jest.fn() }),
}))
jest.mock('./use-budget-month', () => ({ useBudgetMonth: () => ({ data: { budget: mockBudget } }) }))
jest.mock('./use-budget-income-mutation', () => ({
  ...jest.requireActual<typeof import('./use-budget-income-mutation')>('./use-budget-income-mutation'),
  useBudgetIncomeMutation: () => ({ mutateAsync: mockWrite, isPending: mockPending }),
}))

const [income] = mockBudget.incomes

async function renderRoute(incomeId?: number) {
  mockParams = { budgetId: '7', year: '2026', month: '4', ...(incomeId === undefined ? {} : { incomeId: String(incomeId) }) }
  const i18n = await initMobileI18n('en')
  const route = () => <I18nextProvider i18n={i18n}><BudgetIncomeRoute /></I18nextProvider>
  const view = await render(route())
  // The write is still marked pending when its promise resolves.
  mockWrite.mockImplementation(async () => { mockPending = true; await view.rerender(route()) })
  return view
}

describe('the income route', () => {
  beforeEach(() => { mockBack.mockReset(); mockWrite.mockReset(); mockPending = false; mockRemovalBlocked = false })
  afterEach(() => jest.restoreAllMocks())

  it('saves the full one-time amount in the month that opened the editor', async () => {
    const view = await renderRoute()
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Tax refund')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '1200')
    await fireEvent.press(view.getByText('Monthly'))
    await fireEvent.press(view.getByRole('radio', { name: 'One-time' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
    expect(mockWrite.mock.calls[0][0].income).toEqual({ name: 'Tax refund', amount: 1200, isRecurrent: false, recurrency: 'ONE_TIME', oneTimeMonth: 202604 })
  })

  it('leaves once a new income is saved, though the write still reads as pending', async () => {
    const view = await renderRoute()
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Rent')
    await fireEvent.changeText(view.getByLabelText('Amount per occurrence'), '300')
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
    expect(mockWrite.mock.calls).toEqual([[{ budgetId: 7, incomeId: null, income: { name: 'Rent', amount: 300, isRecurrent: true, recurrency: 'MONTHLY' } }]])
  })

  it('asks before it closes a new income with changes, and leaves an untouched one at once', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    const untouched = await renderRoute()
    await fireEvent.press(untouched.getByRole('button', { name: 'Close' }))
    expect(mockBack).toHaveBeenCalledTimes(1)
    await untouched.unmount()

    const changed = await renderRoute()
    await fireEvent.changeText(changed.getByLabelText('Income name'), 'Rent')
    expect(mockRemovalBlocked).toBe(true)
    await fireEvent.press(changed.getByRole('button', { name: 'Close' }))
    expect(alert).toHaveBeenCalledTimes(1)
    expect(mockBack).toHaveBeenCalledTimes(1)
    await act(async () => alert.mock.lastCall?.[2]?.[1]?.onPress?.())
    expect(mockBack).toHaveBeenCalledTimes(2)
  })

  it('leaves once an income is deleted', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    const view = await renderRoute(income.budgetTemplateIncomeKey)
    await fireEvent.press(view.getByRole('button', { name: 'Delete income' }))
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
    expect(mockWrite.mock.calls).toEqual([[{ budgetId: 7, incomeId: income.budgetTemplateIncomeKey, income: null }]])
  })

  it('leaves without a request when nothing was changed', async () => {
    const view = await renderRoute(income.budgetTemplateIncomeKey)
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
    expect(mockWrite).not.toHaveBeenCalled()
  })

  it('stays when saving fails', async () => {
    const view = await renderRoute(income.budgetTemplateIncomeKey)
    await fireEvent.changeText(view.getByLabelText('Income name'), 'Pay')
    mockWrite.mockRejectedValue(new ApiError('http', 500))
    await fireEvent.press(view.getByRole('button', { name: 'Save income' }))
    await waitFor(() => expect(view.getByText('The income could not be saved. Try again.')).toBeTruthy())
    expect(mockBack).not.toHaveBeenCalled()
  })

  it('says so when the income is no longer in the budget', async () => {
    const view = await renderRoute(999)
    expect(view.getByText('This income is no longer in the budget.')).toBeTruthy()
  })
})
