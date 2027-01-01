import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ExpenseGroupDetailRoute } from './expense-groups-routes'
import { groupFixture, groupMembers } from './test-fixtures'

const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockReplace = jest.fn()
let mockFocused = true

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ groupId: '4' }),
  useNavigation: () => ({ isFocused: () => mockFocused }),
  useRouter: () => ({ push: jest.fn(), replace: mockReplace }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ runtime: { epochId: 3, apiClient: { read: mockRead, write: mockWrite } }, blockAccess: jest.fn() }),
}))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => false }))

const household = {
  members: [
    { appuserKey: 10, emailAddress: 'ana@example.com', firstName: 'Ana', lastName: 'Sousa', role: 'owner' },
    { appuserKey: 11, emailAddress: 'rui@example.com', firstName: 'Rui', role: 'member' },
  ],
  maxMembers: 6,
  pendingInvites: [],
  viewerAppuserKey: 10,
}
let members = groupMembers
let answer: () => void

beforeEach(() => {
  members = groupMembers
  mockFocused = true
  mockReplace.mockClear()
  mockRead.mockImplementation(async ({ path }: { path: string }) => {
    if (path === '/v1/expense-groups/4') return { group: { ...groupFixture, members } }
    if (path === '/v1/household') return household
    if (path.endsWith('/balances')) return { expenseGroupKey: 4, currencies: [] }
    if (path.endsWith('/shares')) return { expenses: [] }
    if (path.endsWith('/settlements')) return { settlements: [] }
    throw new Error(`Unexpected read ${path}`)
  })
  // The API answers when the test says so.
  mockWrite.mockImplementation((endpoint: { path: string }, options: { commit: () => void }) => new Promise((resolve) => {
    answer = () => {
      if (endpoint.path.endsWith('/members/1')) members = groupMembers.slice(1)
      options.commit()
      resolve({})
    }
  }))
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
})
afterEach(() => jest.restoreAllMocks())

async function renderRoute() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={await initMobileI18n('en')}>
        <ExpenseGroupDetailRoute />
      </I18nextProvider>
    </QueryClientProvider>,
  )
}
type View = Awaited<ReturnType<typeof renderRoute>>
async function leave(view: View) {
  await fireEvent.press(await view.findByRole('button', { name: 'Actions for Ana' }))
  await fireEvent.press(view.getByRole('menuitem', { name: 'Leave group' }))
  await waitFor(() => expect(mockWrite).toHaveBeenCalled())
}
const reply = () => act(async () => answer())

afterEach(() => mockWrite.mockReset())

it('lets someone who left add themselves back', async () => {
  const view = await renderRoute()
  await leave(view)
  await reply()
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/groups'))
  await waitFor(() => expect(view.queryByRole('button', { name: 'Actions for Ana' })).toBeNull())
  await fireEvent.press(view.getByRole('button', { name: 'Add person' }))
  await fireEvent.press(await view.findByRole('button', { name: 'Ana Sousa' }))
  expect(mockWrite.mock.calls[1]).toMatchObject([{ method: 'POST', path: '/v1/expense-groups/4/members' }, { body: { householdMemberId: 10 } }])
  expect(view.queryByRole('button', { name: 'Rui' })).toBeNull()
})

it.each([
  ['leaving', leave],
  ['deleting the group', async (view: View) => {
    await fireEvent.press(await view.findByRole('button', { name: 'More actions' }))
    await fireEvent.press(view.getByRole('button', { name: 'Delete group' }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalled())
  }],
])('stays on the page the person went to when the answer to %s comes late', async (_label, change) => {
  const view = await renderRoute()
  await change(view)
  mockFocused = false
  await reply()
  expect(mockReplace).not.toHaveBeenCalled()
})
