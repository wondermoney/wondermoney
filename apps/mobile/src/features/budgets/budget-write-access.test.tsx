import { render } from '@testing-library/react-native'

import AddCategory from '@/app/(app)/budgets/[budgetId]/categories/add'
import EditBudget from '@/app/(app)/budgets/[budgetId]/edit'
import Income from '@/app/(app)/budgets/[budgetId]/income'
import CreateBudget from '@/app/(app)/budgets/create'
import { ApiError } from '@/lib/api/errors'

const mockEditor = jest.fn(() => null)
const mockHousehold = jest.fn()
const mockRedirect = jest.fn((_props: unknown) => null)
jest.mock('expo-router', () => ({ Redirect: (props: unknown) => mockRedirect(props) }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => mockHousehold() }))
jest.mock('./budget-add-category-route', () => ({ BudgetAddCategoryRoute: () => mockEditor() }))
jest.mock('./budget-edit-route', () => ({ BudgetEditRoute: () => mockEditor() }))
jest.mock('./budget-create-route', () => ({ BudgetCreateRoute: () => mockEditor() }))
jest.mock('./budget-income-route', () => ({ BudgetIncomeRoute: () => mockEditor() }))

it.each([AddCategory, EditBudget, Income, CreateBudget])('guards direct navigation to %p until write access is confirmed', async Route => {
  mockEditor.mockClear()
  mockRedirect.mockClear()
  mockHousehold.mockReturnValue({ isPending: true })
  const view = await render(<Route />)
  expect(mockEditor).not.toHaveBeenCalled()
  expect(mockRedirect).not.toHaveBeenCalled()

  const household = (role: string) => ({ data: { viewerAppuserKey: 7, members: [{ appuserKey: 7, role }] } })
  mockHousehold.mockReturnValue(household('viewer'))
  await view.rerender(<Route />)
  expect(mockRedirect).toHaveBeenCalledWith({ href: '/budgets' })
  expect(mockEditor).not.toHaveBeenCalled()

  mockHousehold.mockReturnValue({ ...household('member'), isError: true, error: new ApiError('http', 403, { serverCode: 'forbidden' }) })
  await view.rerender(<Route />)
  expect(mockEditor).not.toHaveBeenCalled()

  mockHousehold.mockReturnValue(household('member'))
  await view.rerender(<Route />)
  expect(mockEditor).toHaveBeenCalled()

  // A server that can't be reached doesn't close a form someone is filling in.
  mockRedirect.mockClear()
  mockHousehold.mockReturnValue({ ...household('member'), isError: true, error: new ApiError('network') })
  await view.rerender(<Route />)
  expect(mockRedirect).not.toHaveBeenCalled()
})
