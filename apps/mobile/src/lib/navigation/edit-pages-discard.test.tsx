import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack, router } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import { I18nextProvider } from 'react-i18next'
import { Alert, BackHandler, Text } from 'react-native'

import { BudgetAccountsRoute } from '@/features/budgets/budget-accounts-route'
import { BudgetIncomeRoute } from '@/features/budgets/budget-income-route'
import { AssetEditRoute, ValuationRoute } from '@/features/manual-assets/asset-routes'
import { PortfolioSettingsRoute } from '@/features/portfolios/portfolio-settings-route'
import { RecurringRoute } from '@/features/recurring/recurring-route'
import { ProfileEditRoute } from '@/features/self/profile-edit-route'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

/** The edit pages in the real router: each way out asks once when something was changed. */

const mockSave = jest.fn()
let mockSaving = false
const mockForm = () => ({ mutateAsync: mockSave, isPending: mockSaving, variables: { kind: 'update', id: 7 }, unknownOutcome: null })
const mockOther = { mutateAsync: jest.fn(), mutate: jest.fn(), isPending: false, isError: false }
const mockRead = (data: unknown) => ({ data, isFetchedAfterMount: true, refetch: jest.fn(async () => ({ data })) })
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ signOut: jest.fn(), blockAccess: jest.fn() }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ ...jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS, roleConfirmed: true, readOnly: false }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockRead({ accounts: [{ accountKey: 1, accountName: 'Everyday', isPrivate: false }, { accountKey: 2, accountName: 'Savings', isPrivate: false }] }) }))
jest.mock('@/features/categories/use-categories', () => ({ useCategories: () => mockRead({ categories: [] }) }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => mockRead({ profile: { firstName: 'Ana', lastName: 'Silva' } }) }))
jest.mock('@/features/self/use-update-profile', () => ({ ...jest.requireActual('@/features/self/use-update-profile'), useUpdateProfile: () => mockForm() }))
jest.mock('@/features/manual-assets/use-manual-assets', () => ({
  useManualAssets: () => mockRead(undefined),
  useManualAsset: () => mockRead(jest.requireActual<typeof import('@/features/manual-assets/test-fixtures')>('@/features/manual-assets/test-fixtures').assetDetailFixture()),
}))
jest.mock('@/features/manual-assets/use-manual-asset-writes', () => ({
  ...jest.requireActual('@/features/manual-assets/use-manual-asset-writes'),
  useUpdateManualAsset: () => mockForm(),
  useCorrectValuation: () => mockForm(),
  useRecordValuation: () => mockOther,
}))
jest.mock('@/features/portfolios/use-portfolio-metadata', () => ({ usePortfolioMetadata: () => mockRead({ portfolio: { portfolioKey: 1, name: 'Long term', description: null, currencyKey: { code: 'EUR' } } }) }))
jest.mock('@/features/portfolios/use-portfolio-settings', () => ({ ...jest.requireActual('@/features/portfolios/use-portfolio-settings'), usePortfolioSettings: () => mockForm() }))
jest.mock('@/features/portfolios/use-delete-portfolio', () => ({ useDeletePortfolio: () => mockOther }))
jest.mock('@/features/budgets/use-budget-accounts', () => ({ useBudgetAccounts: () => mockRead({ accounts: [{ accountKey: 1 }] }) }))
jest.mock('@/features/budgets/use-budget-detail', () => ({ useBudgetDetail: () => mockRead({ budget: { visibility: 'household' } }) }))
jest.mock('@/features/budgets/use-budget-accounts-mutation', () => ({ ...jest.requireActual('@/features/budgets/use-budget-accounts-mutation'), useBudgetAccountsMutation: () => mockForm() }))
jest.mock('@/features/budgets/use-budget-month', () => ({ useBudgetMonth: () => mockRead({ budget: jest.requireActual<typeof import('@/features/budgets/test-fixtures')>('@/features/budgets/test-fixtures').budgetFixture }) }))
jest.mock('@/features/budgets/use-budget-income-mutation', () => ({ ...jest.requireActual('@/features/budgets/use-budget-income-mutation'), useBudgetIncomeMutation: () => mockForm() }))
jest.mock('@/features/recurring/use-recurring-items', () => ({ useRecurringItems: () => mockRead({ items: [jest.requireActual<typeof import('@/features/recurring/test-fixtures')>('@/features/recurring/test-fixtures').recurringItemFixture] }) }))
jest.mock('@/features/recurring/use-recurring-summary', () => ({ useRecurringSummary: () => mockRead(jest.requireActual<typeof import('@/features/recurring/test-fixtures')>('@/features/recurring/test-fixtures').recurringSummaryFixture) }))
jest.mock('@/features/recurring/use-recurring-occurrences', () => ({ useRecurringOccurrences: () => mockRead({ items: [] }) }))
jest.mock('@/features/recurring/use-recurring-mutations', () => ({ useRecurringMutations: () => mockForm() }))

const listeners: (() => boolean | null | undefined)[] = []
jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
  const handler = listener as () => boolean | null | undefined
  listeners.push(handler)
  return { remove: () => { listeners.splice(listeners.indexOf(handler), 1) } }
})

const type = (label: string, text: string) => () => fireEvent.changeText(screen.getByLabelText(label), text)
const toggleSavings = () => fireEvent.press(screen.getByRole('checkbox', { name: 'Savings' }))
const openPayment = () => fireEvent.press(screen.getByTestId('recurring-edit'))
/** `save` is what to press to save it, in order. */
type Page = Readonly<{ page: string; save: readonly string[]; url: string; ready?: () => Promise<unknown>; closeLabel?: string; isOpen: () => boolean; change: () => Promise<unknown>; undo: () => Promise<unknown> }>
const has = (label: string) => () => screen.queryByLabelText(label) !== null
const pages: readonly Page[] = [
  { page: 'a profile', save: ['profileEdit.save'], url: '/settings/profile/edit', isOpen: has('Last name'), change: type('Last name', 'Costa'), undo: type('Last name', 'Silva') },
  { page: 'an asset', save: ['manualAssetEdit.save'], url: '/assets/7/edit', isOpen: has('Notes, optional'), change: type('Notes, optional', 'Near the river'), undo: type('Notes, optional', '') },
  { page: 'a past value', save: ['manualAssetValuation.save'], url: '/assets/7/value?valuationId=100', isOpen: has('Note, optional'), change: type('Note, optional', 'By the bank'), undo: type('Note, optional', '') },
  { page: 'a portfolio', save: ['portfolioSettings.review', 'portfolioSettings.confirm'], url: '/portfolio/1/settings', isOpen: has('Description'), change: type('Description', 'For the children'), undo: type('Description', '') },
  { page: "a budget's accounts", save: ['budgetAccounts.save'], url: '/budgets/1/accounts', isOpen: () => screen.queryByRole('checkbox', { name: 'Savings' }) !== null, change: toggleSavings, undo: toggleSavings },
  { page: 'an income', save: ['budgetIncome.save'], url: '/budgets/1/income?incomeId=2', isOpen: has('Income name'), change: type('Income name', 'Pension'), undo: type('Income name', 'Salary') },
  { page: 'a recurring payment', save: ['recurring.editor.save'], url: '/accounts/recurring', ready: openPayment, closeLabel: 'Cancel', isOpen: has('Display name'), change: type('Display name', 'Radio'), undo: type('Display name', 'Music service') },
]

async function open({ url, ready, isOpen }: Page) {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient()
  const page = (name: string) => function Elsewhere() { return <Text>{name}</Text> }
  await renderRouter({
    _layout: () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Stack /></I18nextProvider></QueryClientProvider>,
    index: page('Home'),
    'accounts/index': page('Accounts'),
    'accounts/recurring': RecurringRoute,
    'assets/[assetId]/index': page('Asset'),
    'assets/[assetId]/edit': AssetEditRoute,
    'assets/[assetId]/value': ValuationRoute,
    'budgets/index': page('Budgets'),
    'budgets/[budgetId]/accounts': BudgetAccountsRoute,
    'budgets/[budgetId]/income': BudgetIncomeRoute,
    'portfolio/[portfolioId]/index': page('Portfolio'),
    'portfolio/[portfolioId]/settings': PortfolioSettingsRoute,
    'settings/profile/edit': ProfileEditRoute,
  }, { initialUrl: '/' })
  await act(async () => router.push(url as '/'))
  await ready?.()
  expect(isOpen()).toBe(true)
  return i18n
}
/** What the swipe back on iOS does: the router removes the page. */
const swipe = () => act(async () => router.back())
/** As on Android, the last listener to take the press ends it; without one the router goes back. */
const androidBack = () => act(async () => {
  for (const listener of [...listeners].reverse()) if (listener()) return
  router.back()
})
const closeButton = (form: Page) => () => fireEvent.press(screen.getByRole('button', { name: form.closeLabel ?? 'Close' }))

beforeEach(() => { mockSave.mockReset(); mockSaving = false })

describe.each(pages)('editing $page', (form) => {
  it.each([
    ['the swipe back', () => swipe],
    ['its close button', closeButton],
    ['Android Back', () => androidBack],
  ])('asks once on the way out through %s', async (_way, leave) => {
    await open(form)
    await form.change()
    await expectAskedBeforeClosing(leave(form), form.isOpen)
  })

  it('closes at once when a change was taken back', async () => {
    await open(form)
    await form.change()
    await form.undo()
    await expectClosedAtOnce(closeButton(form), form.isOpen)
  })

  it('goes on after its save without asking', async () => {
    mockSave.mockResolvedValue({ portfolio: { portfolioKey: 1 } })
    const i18n = await open(form)
    await form.change()
    await expectClosedAtOnce(async () => {
      for (const label of form.save) await fireEvent.press(screen.getByRole('button', { name: i18n.t(label) }))
    }, form.isOpen)
    expect(mockSave).toHaveBeenCalledTimes(1)
  })

  it('stays without asking while its save runs', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    await open(form)
    mockSaving = true
    await form.change()
    await swipe()
    await androidBack()
    await closeButton(form)()
    expect(form.isOpen()).toBe(true)
    expect(alert).not.toHaveBeenCalled()
  })
})
