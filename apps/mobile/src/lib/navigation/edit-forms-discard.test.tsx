import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack, router } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Alert, BackHandler, Text } from 'react-native'

import { AccountEditRoute } from '@/features/accounts/account-edit-route'
import { BudgetEditRoute } from '@/features/budgets/budget-edit-route'
import { GoalDetailRoute } from '@/features/goals/goal-detail-route'
import { LoanEditRoute } from '@/features/loans/loan-edit-route'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

/** The edit forms in the real router: every way out asks once, in the form's own words. */

// A sheet is a native window; on Android, Back reaches it as `requestClose`.
jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native')
  return Object.defineProperty(Object.create(native), 'Modal', {
    value: ({ children, onRequestClose, visible = true }: { children: ReactNode; onRequestClose: () => void; visible?: boolean }) =>
      visible ? <native.View {...{ testID: 'sheet-window', onRequestClose }}>{children}</native.View> : null,
  })
})

const mockSave = jest.fn()
const mockDelete = jest.fn()
let mockSaving = false
const mockWrite = (mutateAsync: jest.Mock = jest.fn()) => ({ mutateAsync, isPending: false })
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: jest.fn() }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => ({ data: { accounts: [] } }) }))
jest.mock('@/features/accounts/use-account', () => ({ useAccount: () => ({ data: { account: { accountKey: 1, accountName: 'Everyday', isPrivate: false, isOwnedByViewer: true, myAccess: 'owner' } } }) }))
jest.mock('@/features/accounts/use-account-metadata-mutation', () => ({ ...jest.requireActual('@/features/accounts/use-account-metadata-mutation'), useAccountMetadataMutation: () => ({ mutateAsync: mockSave, isPending: mockSaving }) }))
jest.mock('@/features/accounts/use-account-delete-mutation', () => ({ useAccountDeleteMutation: () => mockWrite(mockDelete) }))
jest.mock('@/features/accounts/use-account-shares', () => ({ useAccountShares: () => ({ isUnsupported: true }), useAccountSharesMutation: () => mockWrite() }))
jest.mock('@/features/accounts/use-account-ownership', () => ({ useAccountOwnership: () => ({ isUnsupported: true }), useAccountOwnershipMutation: () => mockWrite() }))
jest.mock('@/features/accounts/use-credit-card-mutation', () => ({ useCreditCardMutation: () => mockWrite() }))
jest.mock('@/features/budgets/use-budget-detail', () => ({ useBudgetDetail: () => ({ data: { budget: { budgetKey: 1, name: 'Household plan', description: null } } }) }))
jest.mock('@/features/budgets/use-budget-metadata-mutation', () => ({ ...jest.requireActual('@/features/budgets/use-budget-metadata-mutation'), useBudgetMetadataMutation: () => ({ mutateAsync: mockSave, isPending: mockSaving }) }))
jest.mock('@/features/budgets/use-budget-delete-mutation', () => ({ useBudgetDeleteMutation: () => mockWrite(mockDelete) }))
jest.mock('@/features/loans/use-loan', () => ({ useLoan: () => ({ data: { loan: jest.requireActual('@/features/loans/test-fixtures').loanFixture } }) }))
jest.mock('@/features/loans/use-loan-metadata-mutation', () => ({ ...jest.requireActual('@/features/loans/use-loan-metadata-mutation'), useLoanMetadataMutation: () => ({ mutateAsync: mockSave, isLoanPending: () => mockSaving, requiresAuthoritativeRefresh: () => false }) }))
jest.mock('@/features/manual-assets/use-manual-assets', () => ({ useManualAssets: () => ({}) }))
jest.mock('@/features/goals/use-goal-detail', () => ({
  useGoalDetail: () => {
    const { summary, ...goal } = jest.requireActual<typeof import('@/features/goals/test-fixtures')>('@/features/goals/test-fixtures').goalFixture
    return { data: { detail: { goal, summary }, activities: [], totalActivities: 0 } }
  },
}))
jest.mock('@/features/goals/use-goal-mutations', () => ({ useGoalMutations: () => ({ mutateAsync: mockSave, isGoalPending: () => mockSaving, isGoalUnknown: () => false, isGoalWriteBlocked: () => false }) }))

const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
const listeners: (() => boolean | null | undefined)[] = []
jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
  const handler = listener as () => boolean | null | undefined
  listeners.push(handler)
  return { remove: () => { listeners.splice(listeners.indexOf(handler), 1) } }
})

const forms = [
  { form: 'an account', url: '/accounts/1/edit', closesTo: '/accounts/1', words: 'Your unsaved account changes will be lost.' },
  { form: 'a budget', url: '/budgets/1/edit', closesTo: '/budgets', words: 'Your unsaved budget changes will be lost.' },
  { form: 'a loan', url: '/loans/1/edit', closesTo: '/loans/1', words: 'Your unsaved loan changes will be lost.' },
]

async function open(url: string) {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient()
  const page = (name: string) => function Page() { return <Text>{name}</Text> }
  const view = await renderRouter({
    _layout: () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Stack /></I18nextProvider></QueryClientProvider>,
    index: page('Home'),
    'accounts/index': page('Accounts'),
    'accounts/[accountId]/index': page('Account'),
    'accounts/[accountId]/edit': AccountEditRoute,
    'budgets/index': page('Budgets'),
    'budgets/[budgetId]/edit': BudgetEditRoute,
    'loans/[loanId]/index': page('Loan'),
    'loans/[loanId]/edit': LoanEditRoute,
    'goals/index': page('Goals'),
    'goals/[goalId]': GoalDetailRoute,
  }, { initialUrl: '/' })
  await act(async () => router.push(url as '/'))
  expect(view.getPathname()).toBe(url)
  return view
}
/** What the swipe back on iOS does: the router removes the page. */
const swipe = () => act(async () => router.back())
const close = () => fireEvent.press(screen.getByRole('button', { name: 'Close' }))
/** As on Android, the last listener to take the press ends it; without one the router goes back. */
const androidBack = () => act(async () => {
  for (const listener of [...listeners].reverse()) if (listener()) return
  router.back()
})
const answer = (style: 'cancel' | 'destructive') => act(async () => alert.mock.lastCall?.[2]?.find((button) => button.style === style)?.onPress?.())

beforeEach(() => { alert.mockClear(); mockSave.mockReset(); mockDelete.mockReset(); mockSaving = false })

describe.each(forms)('editing $form', ({ url, closesTo, words }) => {
  it.each([
    ['the swipe back', swipe, '/'],
    ['its close button', close, closesTo],
    ['Android Back', androidBack, closesTo],
  ])('asks once on the way out through %s', async (_way, leave, destination) => {
    const view = await open(url)
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await leave()
    expect(view.getPathname()).toBe(url)
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert.mock.lastCall?.[1]).toBe(words)
    await answer('cancel')
    expect(screen.getByLabelText('Name').props.value).toBe('Renamed')
    await leave()
    await answer('destructive')
    expect(alert).toHaveBeenCalledTimes(2)
    expect(view.getPathname()).toBe(destination)
  })

  it('leaves at once when nothing was changed or a change was taken back', async () => {
    const view = await open(url)
    const name = screen.getByLabelText('Name').props.value as string
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await fireEvent.changeText(screen.getByLabelText('Name'), name)
    await swipe()
    expect(view.getPathname()).toBe('/')
    expect(alert).not.toHaveBeenCalled()
  })

  it('leaves Android Back to a page opened on top of it, and asks again once it is back in front', async () => {
    const view = await open(url)
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await act(async () => router.push('/goals'))
    expect(view.getPathname()).toBe('/goals')
    await androidBack()
    expect(view.getPathname()).toBe(url)
    expect(alert).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Name').props.value).toBe('Renamed')
    await androidBack()
    expect(view.getPathname()).toBe(url)
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('stays without asking while a save runs', async () => {
    mockSaving = true
    const view = await open(url)
    await swipe()
    await androidBack()
    expect(view.getPathname()).toBe(url)
    expect(alert).not.toHaveBeenCalled()
  })
})

describe.each([
  { form: 'an account', url: '/accounts/1/edit', closesTo: '/accounts/1', write: { accountId: 1, value: { accountName: 'Renamed' } }, said: 'Account changes saved.' },
  { form: 'a budget', url: '/budgets/1/edit', closesTo: '/budgets', write: { budgetId: 1, value: { name: 'Renamed' } }, said: 'Budget changes saved.' },
  { form: 'a loan', url: '/loans/1/edit', closesTo: '/loans/1', write: { loanId: 1, value: { name: 'Renamed' } }, said: 'Loan changes saved.' },
])('saving the settings of $form', ({ url, closesTo, write, said }) => {
  const save = async () => {
    const view = await open(url)
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    announce.mockClear()
    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
    return view
  }

  it('closes the form without asking, and has a screen reader say it was saved', async () => {
    const view = await save()
    expect(mockSave).toHaveBeenCalledWith(write)
    expect(view.getPathname()).toBe(closesTo)
    expect(alert).not.toHaveBeenCalled()
    expect(announce.mock.calls).toEqual([[said, { queue: true }]])
  })

  it('keeps a refused one open with the reason, never says it was saved, and still asks before it goes', async () => {
    mockSave.mockRejectedValue(new ApiError('http', 404))
    const view = await save()
    expect(view.getPathname()).toBe(url)
    expect(screen.getByRole('alert')).toHaveTextContent(/no longer exists/)
    expect(screen.getByLabelText('Name').props.value).toBe('Renamed')
    expect(announce).not.toHaveBeenCalled()
    await swipe()
    expect(alert).toHaveBeenCalledTimes(1)
  })
})

describe("a loan's net worth switch, which saves on its own", () => {
  const turn = async () => {
    const view = await open('/loans/1/edit')
    announce.mockClear()
    await fireEvent(screen.getByRole('switch', { name: 'Include this liability in estimated net worth' }), 'valueChange', false)
    return view
  }

  it('leaves the page open once it is confirmed, with the question gone and the switch in its new place', async () => {
    const view = await turn()
    await fireEvent.press(screen.getByRole('button', { name: 'Confirm change' }))
    expect(mockSave).toHaveBeenCalledWith({ loanId: 1, value: { includeInNetWorth: false } })
    expect(view.getPathname()).toBe('/loans/1/edit')
    expect(screen.queryByRole('button', { name: 'Confirm change' })).toBeNull()
    expect(screen.getByRole('switch', { name: 'Include this liability in estimated net worth' })).not.toBeChecked()
  })

  it('is not lost to a save of the details while it waits for its answer', async () => {
    const view = await turn()
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }))
    expect(mockSave.mock.calls).toEqual([[{ loanId: 1, value: { name: 'Renamed' } }]])
    expect(view.getPathname()).toBe('/loans/1/edit')
    expect(announce.mock.calls).toEqual([['Loan changes saved.', { queue: true }]])
    expect(screen.getByRole('button', { name: 'Confirm change' })).toBeEnabled()
    await swipe()
    expect(alert).toHaveBeenCalledTimes(1)
  })
})

describe("editing a goal's details", () => {
  const edit = async () => {
    const view = await open('/goals/3')
    await fireEvent.press(screen.getByRole('button', { name: 'Manage goal' }))
    await fireEvent.press(screen.getByRole('button', { name: 'Edit goal' }))
    return view
  }

  // The sheet is a window of its own, so Android Back reaches it as a request to close.
  it.each([
    ['the ✕ and the area around it', () => fireEvent.press(screen.getAllByRole('button', { name: 'Cancel' })[0])],
    ['its Cancel button', () => fireEvent.press(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!)],
    ['Android Back', () => fireEvent(screen.getByTestId('sheet-window'), 'requestClose')],
  ])('asks once before the sheet closes through %s', async (_way, leave) => {
    await edit()
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await leave()
    expect(alert).toHaveBeenCalledTimes(1)
    await answer('cancel')
    expect(screen.getByLabelText('Name').props.value).toBe('Renamed')
    await leave()
    await answer('destructive')
    expect(alert).toHaveBeenCalledTimes(2)
    expect(screen.queryByLabelText('Name')).toBeNull()
  })

  it('asks before the page goes away under the sheet', async () => {
    const view = await edit()
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await swipe()
    expect(view.getPathname()).toBe('/goals/3')
    expect(alert).toHaveBeenCalledTimes(1)
    await answer('destructive')
    expect(view.getPathname()).toBe('/')
  })
})

it.each([
  ['account', '/accounts/1/edit', 'Delete account', '/accounts'],
  ['budget', '/budgets/1/edit', 'Delete budget', '/budgets'],
])('leaves a deleted %s without asking about its changes', async (_thing, url, remove, destination) => {
  const view = await open(url)
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
  await fireEvent.press(screen.getByRole('button', { name: remove }))
  await answer('destructive')
  expect(mockDelete).toHaveBeenCalledWith(1)
  expect(view.getPathname()).toBe(destination)
  // Only the question whether to delete it.
  expect(alert).toHaveBeenCalledTimes(1)
})
