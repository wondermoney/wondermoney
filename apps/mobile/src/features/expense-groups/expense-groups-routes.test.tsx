import { render } from '@testing-library/react-native'

import { ExpenseGroupDetailRoute, ExpenseGroupsRoute } from './expense-groups-routes'

const mockRefetchAccess = jest.fn(async () => undefined)
const mockRefetch = jest.fn(async () => undefined)
const mockScreens: { groups: { onRefresh: () => Promise<void> } | null; detail: { onRefresh: () => Promise<void> } | null } = { groups: null, detail: null }

jest.mock('expo-router', () => ({ useNavigation: () => ({ isFocused: () => true }), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({ groupId: '4' }) }))
jest.mock('./use-group-access', () => ({ useGroupAccess: () => ({ access: 'refused', candidates: [], canWrite: false, refetch: mockRefetchAccess }) }))
jest.mock('./use-expense-groups', () => {
  const read = () => ({ data: undefined, isLoading: false, isError: true, isFetching: false, error: null, refetch: mockRefetch })
  return { useExpenseGroups: read, useExpenseGroup: read, useGroupBalances: read, useGroupExpenses: read, useGroupSettlements: read, useCreateExpenseGroup: jest.fn() }
})
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => ({ data: undefined }) }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => ({ data: undefined }) }))
jest.mock('./expense-groups-screen', () => ({ ExpenseGroupsScreen: (props: { onRefresh: () => Promise<void> }) => { mockScreens.groups = props; return null } }))
jest.mock('./expense-group-detail-screen', () => ({ ExpenseGroupDetailScreen: (props: { onRefresh: () => Promise<void> }) => { mockScreens.detail = props; return null } }))

// Without the role a page offers no changes, so refreshing it has to ask for the role again too.
it.each([
  ['the groups', ExpenseGroupsRoute, 'groups', 1],
  ['a group', ExpenseGroupDetailRoute, 'detail', 4],
] as const)('refreshes the role together with %s', async (_label, Route, screen, reads) => {
  mockRefetch.mockClear()
  mockRefetchAccess.mockClear()
  await render(<Route />)
  await mockScreens[screen]!.onRefresh()
  expect(mockRefetch).toHaveBeenCalledTimes(reads)
  expect(mockRefetchAccess).toHaveBeenCalledTimes(1)
})
