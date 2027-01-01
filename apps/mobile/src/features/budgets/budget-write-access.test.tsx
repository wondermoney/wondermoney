import { render } from '@testing-library/react-native'

import AddCategory from '@/app/(app)/budgets/[budgetId]/categories/add'
import EditBudget from '@/app/(app)/budgets/[budgetId]/edit'
import Income from '@/app/(app)/budgets/[budgetId]/income'
import CreateBudget from '@/app/(app)/budgets/create'
import { ApiError } from '@/lib/api/errors'

const mockEditor = jest.fn(() => null)
const mockHousehold = jest.fn()
const mockRedirect = jest.fn((_props: unknown) => null)
let mockDemo = false
jest.mock('expo-router', () => ({ Redirect: (props: unknown) => mockRedirect(props) }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => mockHousehold() }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => mockDemo }))
jest.mock('./budget-add-category-route', () => ({ BudgetAddCategoryRoute: () => mockEditor() }))
jest.mock('./budget-edit-route', () => ({ BudgetEditRoute: () => mockEditor() }))
jest.mock('./budget-create-route', () => ({ BudgetCreateRoute: () => mockEditor() }))
jest.mock('./budget-income-route', () => ({ BudgetIncomeRoute: () => mockEditor() }))

const read = (role: string) => ({ data: { viewerAppuserKey: 7, members: [{ appuserKey: 7, role }] }, errorUpdateCount: 0 })
const failed = { errorUpdateCount: 1, isError: true, error: new ApiError('network') }
const FORMS = [AddCategory, EditBudget, Income, CreateBudget]

beforeEach(() => {
  mockDemo = false
  mockEditor.mockClear()
  mockRedirect.mockClear()
})

it.each(FORMS)('opens %p from a link only once the person may change the household', async Route => {
  mockHousehold.mockReturnValue({ data: undefined, errorUpdateCount: 0, isPending: true })
  const view = await render(<Route />)
  expect(mockEditor).not.toHaveBeenCalled()
  expect(mockRedirect).not.toHaveBeenCalled()

  mockHousehold.mockReturnValue(read('viewer'))
  await view.rerender(<Route />)
  expect(mockRedirect).toHaveBeenCalledWith({ href: '/budgets' })
  expect(mockEditor).not.toHaveBeenCalled()

  mockHousehold.mockReturnValue(read('member'))
  await view.rerender(<Route />)
  expect(mockEditor).toHaveBeenCalled()
})

it.each(FORMS)('keeps %p open when the household cannot be read, as the server decides', async Route => {
  // The first read failed, and then a refresh did.
  for (const household of [{ data: undefined, ...failed }, { ...read('member'), ...failed }]) {
    mockEditor.mockClear()
    mockHousehold.mockReturnValue(household)
    const view = await render(<Route />)
    expect(mockEditor).toHaveBeenCalled()
    await view.unmount()
  }
  expect(mockRedirect).not.toHaveBeenCalled()
})

it('still gives a viewer no form after a failed refresh, nor the demo account one', async () => {
  mockHousehold.mockReturnValue({ ...read('viewer'), ...failed })
  const view = await render(<EditBudget />)
  await view.unmount()
  mockDemo = true
  mockHousehold.mockReturnValue(read('owner'))
  await render(<EditBudget />)
  expect(mockRedirect).toHaveBeenCalledTimes(2)
  expect(mockEditor).not.toHaveBeenCalled()
})
