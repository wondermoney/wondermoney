import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { CategoriesRoute } from './categories-route'

let mockAccess = 'allowed'
const mockRefetch = jest.fn(async () => undefined)
const mockRefetchAccess = jest.fn(async () => undefined)
jest.mock('expo-router', () => ({ useFocusEffect: jest.fn(), useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: mockRefetchAccess }) }))
const categories = { categories: [
  { categoryKey: 1, name: 'FOOD', textColor: '#111111', bgColor: '#AABBCC', icon: 'cooking-pot', isSystemCategory: true, childCategory: [
    { categoryKey: 2, name: 'Lunch', textColor: '#FFFFFF', bgColor: '#123456', icon: 'coffee', isSystemCategory: false },
  ] },
] }
let mockData: typeof categories | undefined = categories
jest.mock('./use-categories', () => ({ useCategories: () => ({ refetch: mockRefetch, data: mockData }) }))
jest.mock('./use-category-write', () => ({
  useCategoryWrite: () => ({ mutate: jest.fn(), isPending: false }),
  useCategoryWriteDemoLocked: () => false,
  useCategoryWriteReview: () => ({ paused: false, review: jest.fn() }),
}))

const renderRoute = async () => {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><CategoriesRoute /></I18nextProvider>)
}

it.each(['checking', 'refused'])('lists the categories with nothing to change while access is %s', async (access) => {
  mockAccess = access
  const view = await renderRoute()
  expect(view.getByText('Lunch')).toBeOnTheScreen()
  expect(view.queryByRole('button', { name: 'Create category' })).not.toBeOnTheScreen()
  expect(view.queryByRole('button', { name: 'Edit Lunch' })).not.toBeOnTheScreen()
  expect(view.queryByRole('switch')).not.toBeOnTheScreen()
})

it('offers every control once access is allowed', async () => {
  mockAccess = 'allowed'
  const view = await renderRoute()
  expect(view.getByRole('button', { name: 'Create category' })).toBeOnTheScreen()
  expect(view.getByRole('button', { name: 'Edit Lunch' })).toBeOnTheScreen()
  expect(view.getByRole('switch')).toBeOnTheScreen()
})

it('asks for the role again with the list', async () => {
  mockData = undefined
  const view = await renderRoute()
  await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
  expect(mockRefetch).toHaveBeenCalledTimes(1)
  expect(mockRefetchAccess).toHaveBeenCalledTimes(1)
})
