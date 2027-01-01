import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Alert, Dimensions, ScrollView, Text, View } from 'react-native'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

import { FormScrollView } from '@/components/ui/form-scroll-view'
import { longestWordWidth } from '@/components/ui/text-width'
import { AccountEditScreen } from '@/features/accounts/account-edit-screen'
import { AccountsScreen } from '@/features/accounts/accounts-screen'
import { OfflineAccountCreateScreen } from '@/features/accounts/offline-account-create-screen'
import { AssistantScreen, type AssistantScreenProps } from '@/features/assistant/assistant-screen'
import { BudgetAccountsScreen } from '@/features/budgets/budget-accounts-screen'
import { BudgetEditScreen } from '@/features/budgets/budget-edit-screen'
import { BudgetIncomeScreen } from '@/features/budgets/budget-income-screen'
import { BudgetMonthScreen } from '@/features/budgets/budget-month-screen'
import { mapBudget } from '@/features/budgets/budgets-view-model'
import { budgetFixture, fixtureT, parentRow, rolloverChildRow } from '@/features/budgets/test-fixtures'
import { GoalCreateScreen, type GoalCreateScreenProps } from '@/features/goals/goal-create-screen'
import { GoalDetailScreen } from '@/features/goals/goal-detail-screen'
import { mapGoalDetail } from '@/features/goals/goal-detail-view-model'
import { goalFixture } from '@/features/goals/test-fixtures'
import { HouseholdJoinScreen } from '@/features/household/household-join-screen'
import { InstallmentPlanCreateScreen } from '@/features/installments/installment-plan-create-screen'
import { InstallmentPlanDetailScreen } from '@/features/installments/installment-plan-detail-screen'
import { InstallmentPlanEditor } from '@/features/installments/installment-plan-editor'
import { planDetailFixture } from '@/features/installments/test-fixtures'
import type { InstallmentLinking } from '@/features/installments/use-installment-linking'
import { LoanCreateScreen } from '@/features/loans/loan-create-screen'
import { LoanDetailScreen } from '@/features/loans/loan-detail-screen'
import { LoanEditScreen } from '@/features/loans/loan-edit-screen'
import { LoanHistory } from '@/features/loans/loan-history'
import { mapLoan, mapRepayments } from '@/features/loans/loans-view-model'
import { loanFixture, repaymentCandidateFixture, repaymentFixture } from '@/features/loans/test-fixtures'
import { AssetCreateScreen } from '@/features/manual-assets/asset-create-screen'
import { AssetDetailScreen } from '@/features/manual-assets/asset-detail-screen'
import { AssetEditScreen } from '@/features/manual-assets/asset-edit-screen'
import { CryptoWalletCreateScreen } from '@/features/manual-assets/crypto-wallet-create-screen'
import type { CryptoWalletActions } from '@/features/manual-assets/crypto-wallet-section'
import { assetDetailFixture, assetFixture, BTC_ADDRESS, HEX_PRIVATE_KEY, walletDetailFixture } from '@/features/manual-assets/test-fixtures'
import type { CryptoWalletWriteFailure } from '@/features/manual-assets/use-crypto-wallet-writes'
import { ValuationScreen } from '@/features/manual-assets/valuation-screen'
import { WatchlistScreen } from '@/features/markets/watchlist-screen'
import { PortfolioLinkSuggestion } from '@/features/net-worth/portfolio-link-suggestion'
import { PortfolioActivityScreen } from '@/features/portfolios/portfolio-activity-screen'
import { PortfolioCreateScreen } from '@/features/portfolios/portfolio-create-screen'
import { PortfolioSettingsScreen } from '@/features/portfolios/portfolio-settings-screen'
import { PortfolioTransactionCreateScreen } from '@/features/portfolios/portfolio-transaction-create-screen'
import { RecurringScreen } from '@/features/recurring/recurring-screen'
import { mapRecurringItems, mapRecurringSummary } from '@/features/recurring/recurring-view-model'
import { recurringItemFixture, recurringSummaryFixture } from '@/features/recurring/test-fixtures'
import { RuleEditorSheet } from '@/features/rules/rule-editor-sheet'
import { ruleSchema } from '@/features/rules/rules-contract'
import { ruleToEditorForm } from '@/features/rules/rules-view-model'
import { TransactionImportColumnsScreen } from '@/features/transactions/transaction-import-columns-screen'
import type { TransactionImportColumnsPhase } from '@/features/transactions/use-transaction-import'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useIsFocused: () => true }))
// The Skia canvas needs a native backend jest doesn't have.
jest.mock('victory-native', () => ({ CartesianChart: () => null, Area: () => null, Line: () => null }))
const mockWrite = jest.fn()
const mockLists: Record<string, unknown> = {
  adjustments: { adjustments: [] },
  category: { categories: [{ categoryKey: 9, name: 'Groceries', isSystemCategory: false, bgColor: null, icon: null, excludeFromSpending: false, childCategory: [] }] },
  account: { accounts: [] },
  tag: { tags: [] },
  'transaction-types': { transactionTypes: [] },
  currencies: { currencies: [] },
}
const mockRuntime = { epochId: 4, apiClient: { read: async ({ path }: { path: string }) => mockLists[path.split('?')[0].split('/').at(-1)!], write: mockWrite } }
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: jest.fn() }) }))
jest.mock('@/features/markets/use-ticker-search', () => ({ useTickerSearch: () => ({ isFetching: false, data: undefined }) }))

const MARGIN = themeTokens.spacing[4]
const PAGE = { y: 100, height: 600 }
/** Every message is here in its page, which is scrolled well past it, as from a Save at the end of a form. */
const MESSAGE = { y: 200, height: 50 }
const SCROLLED = 900
const noop = jest.fn()

let scrollTo: jest.SpyInstance
let keyboardHidden: Set<() => void>
/** What was brought into view, by the texts in it. */
let shown: string[]

const textsOf = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(textsOf).join(' ')
  if (typeof node === 'string') return node
  const props = (node as { props?: { children?: unknown; label?: unknown; title?: unknown; message?: unknown } } | null)?.props
  return props ? [props.label, props.title, props.message, props.children].map(textsOf).join(' ') : ''
}

beforeEach(() => {
  shown = []
  keyboardHidden = new Set()
  jest.spyOn(KeyboardEvents, 'addListener').mockImplementation(((name: string, listener: () => void) => {
    if (name === 'keyboardDidHide') keyboardHidden.add(listener)
    return { remove: () => keyboardHidden.delete(listener) }
  }) as never)
  keyboard(false)
  const scroll = ScrollView.prototype as unknown as { getInnerViewRef: () => object; measureInWindow: (done: (...at: number[]) => void) => void; scrollTo: (options: object) => void }
  scrollTo = jest.spyOn(scroll, 'scrollTo').mockImplementation(() => {})
  scrollTo.mockClear()
  jest.spyOn(scroll, 'getInnerViewRef').mockReturnValue({})
  jest.spyOn(scroll, 'measureInWindow').mockImplementation((done) => done(0, PAGE.y, 375, PAGE.height))
  for (const host of [View, Text]) jest.spyOn(host.prototype as unknown as { measureLayout: (...args: unknown[]) => void }, 'measureLayout')
    .mockImplementation(function (this: unknown, _content, onSuccess) {
      shown.push(textsOf(this));
      (onSuccess as (...at: number[]) => void)(0, MESSAGE.y, 375, MESSAGE.height)
    })
  jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 750, scale: 3, fontScale: 1 })
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false)
})
afterEach(() => { jest.restoreAllMocks() })

function keyboard(up: boolean) {
  jest.spyOn(KeyboardController, 'isVisible').mockReturnValue(up)
  jest.spyOn(KeyboardController, 'state').mockReturnValue({ height: up ? 300 : 0 } as never)
}
let client: QueryClient
beforeEach(() => { client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: 0 } } }) })
afterEach(() => client.clear())
const open = async (node: React.ReactElement, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  const wrapped = (child: React.ReactElement) => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}>{child}</I18nextProvider></QueryClientProvider>
  const view = await render(wrapped(node))
  return { i18n, update: (next: React.ReactElement) => view.rerender(wrapped(next)) }
}
/** Scrolls every page and sheet that is open to where its Save is. */
const scrollDown = async () => {
  const found = screen.root!.queryAll((node) => typeof node.props.onScroll === 'function')
  expect(found.length).toBeGreaterThan(0)
  for (const scroller of found) {
    await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: PAGE.height } } })
    await fireEvent(scroller, 'scroll', { nativeEvent: { contentOffset: { x: 0, y: SCROLLED }, contentSize: { width: 375, height: 5000 }, layoutMeasurement: { width: 375, height: PAGE.height } } })
  }
  scrollTo.mockClear()
  shown = []
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }))
/** The close button in a sheet's title line. */
const closeSheet = (title: string) => fireEvent.press(within(screen.getByRole('header', { name: title }).parent!).getByRole('button', { name: 'Close' }))
const expectShown = (text: RegExp) => {
  expect(shown).toEqual([expect.stringMatching(text)])
  expect(scrollTo.mock.calls).toEqual([[{ y: MESSAGE.y - MARGIN, animated: true }]])
}

/** Answers every question with its button that isn't Cancel. */
const confirmQuestions = () => jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find(({ style }) => style !== 'cancel')?.onPress?.() })
/** The same refusal twice in a row, each time from where `refuse` is pressed. */
const expectShownEachTime = async (refuse: () => Promise<unknown>, text: RegExp) => {
  for (let time = 0; time < 2; time++) {
    await scrollDown()
    await refuse()
    expectShown(text)
  }
}
/** For a form whose route holds the refusal: it is gone while the next save runs. */
const expectAnswerShown = async <F,>(form: (failure: F | null) => React.ReactElement, failure: F, text: RegExp) => {
  const { update } = await open(form(null))
  await expectShownEachTime(async () => {
    await update(form(null))
    await update(form(failure))
  }, text)
}
/** Every label and text on the page, from top to bottom. */
type Rendered = ReturnType<typeof screen.toJSON> | string
const labelsOf = (node: Rendered | readonly Rendered[]): string[] => {
  if (node === null) return []
  if (typeof node === 'string') return [node]
  if ('props' in node) return [...(typeof node.props.accessibilityLabel === 'string' ? [node.props.accessibilityLabel] : []), ...labelsOf(node.children as readonly Rendered[] ?? [])]
  return node.flatMap((child) => labelsOf(child))
}
/** That these texts and labels come one after the other on the page. */
const expectInOrder = (...texts: string[]) => {
  const page = labelsOf(screen.toJSON())
  const places = texts.map((text) => page.indexOf(text))
  expect(places).not.toContain(-1)
  expect(places).toEqual([...places].sort((a, b) => a - b))
}
const forbidden = () => Promise.reject(new ApiError('http', 403))
const currencies = [{ currencyKey: 1, code: 'EUR', description: 'Euro' }]

const rollover = mapBudget({ ...budgetFixture, categories: [parentRow, { ...rolloverChildRow(0), category_adjustment: -30 }] }, fixtureT)
const month = (props: Partial<React.ComponentProps<typeof BudgetMonthScreen>>, budget = rollover) => (
  <BudgetMonthScreen onBack={noop} onNext={noop} onPrevious={noop} onRetry={noop} state={{ status: 'loaded', budget, hasPrevious: true, hasNext: true }} {...props} />
)
const category = rollover.categories[0].children[0].name

describe("a refused save in a budget's category editor", () => {
  const tooMuch = () => Promise.reject(new ApiError('http', 400, { serverCode: 'budget_adjustment_over_left' }))
  const edit = async (onSave = tooMuch) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find(({ text }) => text?.startsWith('Edit'))?.onPress?.() })
    const { update } = await open(month({ onSaveCategory: onSave }))
    await press(`Actions for ${category}`)
    alert.mockRestore()
    await fireEvent.changeText(screen.getByLabelText('Adjustment this month'), '500')
    await scrollDown()
    return update
  }

  it('is brought into view in the page of the month, each time', async () => {
    await edit()
    await press('Save category budget')
    expectShown(/more than this category has left/)

    await scrollDown()
    await press('Save category budget')
    expectShown(/more than this category has left/)
  })

  it('is brought into view once the keyboard has left', async () => {
    await edit()
    keyboard(true)
    await press('Save category budget')
    expect(screen.getByRole('alert')).toHaveTextContent(/more than this category has left/)
    expect(scrollTo).not.toHaveBeenCalled()
    await act(async () => {
      keyboard(false)
      keyboardHidden.forEach((listener) => listener())
    })
    expectShown(/more than this category has left/)
  })

  it('leaves the button its label, and says that it is busy', async () => {
    const update = await edit()
    const button = () => screen.getByRole('button', { name: 'Save category budget' })
    expect(button()).toHaveTextContent('Save')
    await update(month({ categoryPending: true, onSaveCategory: tooMuch }))
    expect(button()).toHaveTextContent('Save')
    expect(button().props.accessibilityState).toEqual({ busy: true, disabled: true })
  })

  it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('has a Save button whose words stay whole with large text in %s', async (locale) => {
    const i18n = await initMobileI18n(locale)
    const label = i18n.t('common.save')
    // 375pt less the page's and the subcategory's insets, the editor's and the button's own padding and borders.
    const room = 375 - 2 * themeTokens.layout.screenPadding - themeTokens.spacing[6] - 2 * (themeTokens.spacing[4] + 1) - 2 * themeTokens.spacing[4]
    // iOS: `accessibility-large`. While it saves, a spinner and its gap come first.
    expect(longestWordWidth(label, 'action', 2.143) + 20 + themeTokens.spacing[2]).toBeLessThanOrEqual(room)
    expect(i18n.t('budgetCategory.save').toLowerCase()).toContain(label.toLowerCase())
  })
})

it('brings a refused removal of a category into view', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find(({ style }) => style === 'destructive')?.onPress?.() })
  await open(month({ onRemoveCategory: () => Promise.reject(new ApiError('http', 403)) }))
  await scrollDown()
  await press(`Actions for ${category}`)
  expectShown(/no longer have access to change/)
})

it('brings a refused choice of accounts into view', async () => {
  const accounts = (failure: 'access' | null) => <BudgetAccountsScreen accounts={[{ id: 9, name: 'Daily account' }]} failure={failure} linkedIds={[9]} onBack={noop} onRefresh={noop} onSubmit={async () => {}} pending={false} status="ready" />
  const { update } = await open(accounts(null))
  await scrollDown()
  await update(accounts('access'))
  expectShown(/no longer have access to change/)
})

describe("a budget's settings", () => {
  const model = { id: 7, name: 'Household plan', description: '', rolloverCarriesOverspend: true, periodStartDay: 1, countsGoals: null }
  const settings = (props: Partial<React.ComponentProps<typeof BudgetEditScreen>>) => <BudgetEditScreen onBack={noop} onRetry={noop} onSaveMetadata={async () => {}} pending={false} state={{ status: 'loaded', model }} {...props} />

  it('bring a refused name into view, each time', async () => {
    await open(settings({}))
    await fireEvent.changeText(screen.getByLabelText('Name'), ' ')
    for (let time = 0; time < 2; time++) {
      await scrollDown()
      await press('Save details')
      expectShown(/Enter a budget name/)
    }
  })

  it('bring a refused delete, from the end of the page, into view', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    await open(settings({ onDeleteBudget: () => Promise.reject(new ApiError('http', 403)) }))
    await scrollDown()
    await press('Delete budget')
    expectShown(/no longer have access to delete/)
  })
})

describe("an account's settings", () => {
  const refuse = (code = 403) => () => Promise.reject(new ApiError('http', code))
  const member = { appuserKey: 4, firstName: 'Rui', lastName: null, role: 'member', isAccountOwner: false, share: null, access: 'write' } as const
  const settings = (props: Partial<React.ComponentProps<typeof AccountEditScreen>> = {}, myAccess?: 'read') => (
    <AccountEditScreen creditCardPending={false} deletePending={false} onBack={noop} onDeleteAccount={refuse()} onRetry={noop} onSaveAccount={refuse()} onSaveCreditCard={refuse(404)} onSaved={noop} pending={false} state={{ status: 'loaded', model: { id: 7, name: 'Everyday', isPrivate: false, isOwnedByViewer: true, myAccess } }} {...props} />
  )
  const sharing = { onSaveSharing: refuse(), sharing: { status: 'loaded' as const, shares: { accountKey: 7, isPrivate: false, canManage: true, members: [member] } } }

  it('bring a refused save into view, each time', async () => {
    await open(settings())
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    for (let time = 0; time < 2; time++) {
      await scrollDown()
      await press('Save details')
      expectShown(/no longer have access to change this account/)
    }
  })

  it.each([['the account', undefined], ['only the sharing', 'read']] as const)('bring a refused sharing into view for someone who can change %s', async (_what, myAccess) => {
    await open(settings(sharing, myAccess))
    await press('Access for Rui, Can edit')
    await fireEvent.press(screen.getByRole('radio', { name: 'Hidden' }))
    await scrollDown()
    await press('Save details')
    expectShown(/no longer have access to change this account's sharing/)
  })

  it('bring a refused delete, from the end of the page, into view, beside a refused save', async () => {
    const error = jest.spyOn(console, 'error')
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
    await open(settings())
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await press('Save details')
    await scrollDown()
    await press('Delete account')
    expectShown(/delete/)
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    expect(error).not.toHaveBeenCalled()
  })
})

it('brings a refused save of a loan into view, each time', async () => {
  const loan = { id: 7, name: 'Home loan', providerName: null, notes: null, includeInNetWorth: true, type: 'MORTGAGE', openingPrincipalBalance: 1000, openingBalanceDate: '2026-01-01', regularPaymentAmount: 100, annualInterestRateBps: 450, termMonths: 12 } as const
  await open(<LoanEditScreen onBack={noop} onDetailsSaved={noop} onRefreshAuthoritative={async () => null} onRetry={noop} onSaveLoan={() => Promise.reject(new ApiError('http', 403))} pending={false} refreshRequired={false} state={{ status: 'loaded', model: loan }} />)
  await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
  for (let time = 0; time < 2; time++) {
    await scrollDown()
    await press('Save details')
    expectShown(/no longer have access/)
  }
})

it('brings a refused save of an income into view', async () => {
  const income = { id: 4, name: 'Salary', amount: 2000, recurrence: 'MONTHLY' as const }
  await open(<BudgetIncomeScreen isSaved={async () => false} onBack={noop} onDelete={async () => {}} onRetry={noop} onSave={() => Promise.reject(new ApiError('http', 404))} pending={false} state={{ status: 'ready', income, currency: 'EUR' }} />)
  await scrollDown()
  await press('Save income')
  expectShown(/no longer in the budget/)
})

describe('a goal', () => {
  const { summary, ...goal } = goalFixture
  const detail = (props: Partial<React.ComponentProps<typeof GoalDetailScreen>> = {}, type?: 'debt_paydown') => {
    const shownGoal = mapGoalDetail({ goal: type ? { ...goal, type, currentBalance: 1000, minimumPayment: 30, annualInterestRateBps: 525, extraPayment: 5 } : goal, summary: { ...summary, availableAmount: 100 } })
    const refuse = () => Promise.reject(new ApiError('http', 403))
    return <GoalDetailScreen accountContext={{ status: 'loaded', accounts: [{ accountId: 55, name: 'Savings account' }] }} goalWriteUnknown={false} isGoalWriteBlocked={() => false} mutationPending={false} onArchive={refuse} onAssign={refuse} onBack={noop} onLinkAccount={refuse} onLoadMore={noop} onLogout={noop} onMoveOut={refuse} onRefresh={noop} onSaveMetadata={refuse} onUndoFunding={refuse} onUnlinkAccount={refuse} state={{ status: 'loaded', data: { goal: shownGoal, activities: [], totalActivities: 0 }, activityStatus: 'loaded', hasMore: false }} {...props} />
  }

  it('brings a refused amount into view in its sheet, each time', async () => {
    await open(detail())
    await press('Move money out')
    await fireEvent.changeText(screen.getByLabelText('Amount'), '5000')
    for (let time = 0; time < 2; time++) {
      await scrollDown()
      await press('Move out of goal')
      expectShown(/cannot exceed the available/)
    }
  })

  it('brings a refused edit into view in its sheet', async () => {
    await open(detail())
    await press('Manage goal')
    await press('Edit goal')
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Another name')
    await scrollDown()
    await press('Save changes')
    expectShown(/access changed/)
  })

  it('brings the first wrong field of a debt into view, which has the only message, each time', async () => {
    await open(detail({}, 'debt_paydown'))
    await press('Manage goal')
    await press('Edit goal')
    await fireEvent.changeText(screen.getByLabelText('Extra monthly payment'), '1.234')
    await fireEvent.changeText(screen.getByLabelText('Annual interest rate (%)'), '1000.001')
    for (let time = 0; time < 2; time++) {
      await scrollDown()
      await press('Save changes')
      expect(screen.getAllByRole('alert')).toHaveLength(2)
      expectShown(/Annual interest rate/)
    }
  })

  it('brings a refused account link into view on its page', async () => {
    await open(detail())
    await fireEvent.press(screen.getByRole('radio', { name: 'Savings account' }))
    await scrollDown()
    await press('Link account context')
    expectShown(/access changed/)
  })

  it('brings a refused new goal into view, but not when it is changed and reviewed again', async () => {
    const create = (failure: GoalCreateScreenProps['failure']) => <GoalCreateScreen confirmedGoalId={null} currencyCode="EUR" detailState="idle" failure={failure} goalsRefreshFailed={false} onBack={noop} onRefreshGoals={async () => {}} onRetryDetails={async () => {}} onSubmit={async () => {}} pending={false} refreshingGoals={false} unknownPayload={null} />
    const { i18n, update } = await open(create(null))
    await fireEvent.changeText(screen.getByLabelText('Goal name'), 'Home reserve')
    await fireEvent.changeText(screen.getByLabelText('Target amount'), '100')
    await press('Review goal')
    await scrollDown()
    await press(i18n.t('goalCreate.confirm'))
    await update(create('general'))
    expectShown(/could not be created/)

    await press(i18n.t('goalCreate.edit'))
    await scrollDown()
    await press('Review goal')
    expect(screen.getByRole('alert')).toBeOnTheScreen()
    expect(scrollTo).not.toHaveBeenCalled()

    await press(i18n.t('goalCreate.confirm'))
    await update(create(null))
    await scrollDown()
    await update(create('general'))
    expectShown(/could not be created/)
  })
})

it('brings a refused manual account into view, each time', async () => {
  await open(<OfflineAccountCreateScreen onReadAccounts={jest.fn()} currencies={currencies} institutions={[]} onBack={noop} onCheckAccounts={async () => {}} onConfirm={async () => 'general'} onCreateAnother={noop} pending={false} unknownGuard={null} />)
  await fireEvent.changeText(screen.getByLabelText('Account name'), 'Savings')
  await fireEvent.changeText(screen.getByLabelText('Opening/current balance'), '10')
  await fireEvent.press(screen.getByRole('button', { name: /^Currency/ }))
  await fireEvent.press(screen.getByRole('radio', { name: 'EUR · Euro' }))
  await press('Review account')
  await expectShownEachTime(() => press('Create manual account'), /account could not be created/)
})

describe('a loan', () => {
  const detail = (props: Partial<React.ComponentProps<typeof LoanDetailScreen>> = {}, status: 'ACTIVE' | 'CLOSED' = 'ACTIVE') => (
    <LoanDetailScreen onBack={noop} onRefresh={noop} state={{ status: 'loaded', loan: mapLoan({ ...loanFixture, status }), history: { status: 'loaded', repayments: mapRepayments({ repayments: [repaymentFixture] }) } }} {...props} />
  )
  const history = (onWrite: () => Promise<void>, editable = true) => detail({
    tools: <LoanHistory currency="EUR" editable={editable} loanId={7} onDirtyChange={noop} onRefresh={async () => {}} onWrite={onWrite} pending={false} refreshRequired={false} />,
  })
  const addAdjustment = async () => {
    await press('Balance adjustments')
    await fireEvent.press(await screen.findByRole('button', { name: 'Add adjustment' }))
    await fireEvent.changeText(screen.getByLabelText('Balance on this date'), '100')
  }

  it('brings a refused new one into view, each time', () => expectAnswerShown(
    (outcome: 'access' | null) => <LoanCreateScreen currencies={currencies} loading={false} metadataError={false} onBack={noop} onCreate={async () => {}} outcome={outcome} pending={false} />,
    'access', /access/,
  ))

  it('brings a refused balance adjustment into view, each time', async () => {
    await open(history(forbidden))
    await addAdjustment()
    await expectShownEachTime(() => press('Save adjustment'), /no longer have access to change this loan/)
  })

  it('brings into view that it was closed meanwhile, but not when another list is opened after', async () => {
    const closed = () => Promise.reject(new ApiError('http', 409, { serverCode: 'loan_closed' }))
    const { update } = await open(history(closed))
    await addAdjustment()
    await scrollDown()
    await press('Save adjustment')
    await update(history(closed, false))
    expectShown(/closed or paid off/)

    await scrollDown()
    await press('Balance adjustments')
    await press('Balance adjustments')
    expect(screen.getByText(/closed or paid off/)).toBeOnTheScreen()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('brings a refused reopening into view, each time', async () => {
    confirmQuestions()
    await open(detail({ onReopen: forbidden }, 'CLOSED'))
    await expectShownEachTime(() => press('Reopen loan'), /no longer have access to change this loan/)
  })

  it('brings a refused change to a repayment into view, each time', async () => {
    await open(detail({ repaymentWorkflow: { candidates: { status: 'loaded', candidates: [repaymentCandidateFixture] }, onRefreshCandidates: noop, onResolveUnknown: async () => true, onWrite: async () => 'invalid', pending: false, refreshing: false, refreshRequired: false } }))
    await press('Review candidate')
    await press('Review allocation')
    await expectShownEachTime(() => press('Confirm change'), /server rejected this allocation/)
  })
})

describe('an installment plan', () => {
  const detail = (props: Partial<React.ComponentProps<typeof InstallmentPlanDetailScreen>>) => (
    <InstallmentPlanDetailScreen backHref="/accounts/7" onDelete={noop} onLogout={noop} onRetry={noop} state={{ status: 'loaded', plan: planDetailFixture, stale: false }} {...props} />
  )
  const linking = (target: number | null, failure: string | null): InstallmentLinking => ({
    target, failure, candidates: { status: 'loaded', rows: [] }, showAllAmounts: false, includePositivePayments: false, pending: false,
    open: noop, close: noop, retryCandidates: noop, toggleShowAllAmounts: noop, toggleIncludePositivePayments: noop, link: async () => {}, unlink: async () => {},
  })

  it('brings a refused new one into view, each time', () => expectAnswerShown(
    (failure: 'access' | null) => <InstallmentPlanCreateScreen accountId={7} currency="EUR" failure={failure} onClose={noop} onSubmit={noop} pending={false} />,
    'access', /do not have access/,
  ))

  it('brings a refused delete into view, each time', () => expectAnswerShown((deleteFailure: 'access' | null) => detail({ deleteFailure }), 'access', /do not have access/))

  it.each([['unlink on its page', null], ['link in its sheet', 3]])('brings a refused %s into view, each time', (_name, target) =>
    expectAnswerShown((failure: string | null) => detail({ linking: linking(target, failure) }), 'installments.failures.access', /do not have access/))

  it('brings a refused edit into view in its sheet, each time', async () => {
    mockWrite.mockRejectedValue(new ApiError('http', 403))
    await open(<InstallmentPlanEditor onClose={noop} plan={planDetailFixture} />)
    await fireEvent.changeText(screen.getByDisplayValue('Laptop'), 'Desk')
    await expectShownEachTime(() => press('Save'), /do not have access/)
  })
})

describe('a portfolio', () => {
  const create = (failure: 'general' | null, unknownPayload: React.ComponentProps<typeof PortfolioCreateScreen>['unknownPayload'] = null) => (
    <PortfolioCreateScreen confirmedPortfolioId={null} currencies={currencies} defaultCurrencyId={1} detailState="idle" failure={failure} listRefreshFailed={false} onBack={noop} onRefreshList={noop} onRetryDetail={noop} onSubmit={async () => {}} pending={false} refreshingList={false} unknownPayload={unknownPayload} />
  )
  const settings = (props: Partial<React.ComponentProps<typeof PortfolioSettingsScreen>> = {}) => (
    <PortfolioSettingsScreen failure={null} model={{ id: 7, name: 'Future', description: null, currency: 'EUR', benchmarkSymbol: null, excluded: false, targetAllocation: null, accountLink: null }} onAcknowledgeReconciliation={noop} onBack={noop} onDismissApplied={noop} onReconcile={async () => {}} onSave={async () => {}} pending={false} reconciling={false} reconciliation={null} unknownPayload={null} {...props} />
  )
  /** Refused, changed and reviewed again, then refused once more. */
  const expectShownOnlyWhenRefused = async (update: (next: React.ReactElement) => Promise<void>, form: (failure: 'general' | null) => React.ReactElement, names: { review: string; confirm: string; edit: string }, text: RegExp) => {
    await press(names.review)
    await scrollDown()
    await press(names.confirm)
    await update(form('general'))
    expectShown(text)

    await scrollDown()
    await press(names.edit)
    await press(names.review)
    expect(screen.getByRole('alert')).toBeOnTheScreen()
    expect(scrollTo).not.toHaveBeenCalled()

    await press(names.confirm)
    await update(form(null))
    await scrollDown()
    await update(form('general'))
    expectShown(text)
  }

  it('brings a refused new one into view, but not when it is changed and reviewed again', async () => {
    const { update } = await open(create(null))
    await fireEvent.changeText(screen.getByLabelText('Portfolio name'), 'Future')
    await expectShownOnlyWhenRefused(update, create, { review: 'Review portfolio', confirm: 'Create portfolio', edit: 'Edit' }, /Could not create the portfolio/)
  })

  it('brings into view that a new one may have been created', async () => {
    const { update } = await open(create(null))
    await fireEvent.changeText(screen.getByLabelText('Portfolio name'), 'Future')
    await press('Review portfolio')
    await scrollDown()
    await update(create(null, { name: 'Future', currencyId: 1 }))
    expectShown(/portfolio may have been created/)
  })

  it('brings refused settings into view, but not when they are changed and reviewed again', async () => {
    const form = (failure: 'general' | null) => settings({ failure })
    const { update } = await open(form(null))
    await fireEvent.changeText(screen.getByLabelText('Portfolio name'), 'Renamed')
    await expectShownOnlyWhenRefused(update, form, { review: 'Review changes', confirm: 'Confirm changes', edit: 'Edit changes' }, /Could not save portfolio settings/)
  })

  it('brings into view that its settings may have been saved', () => expectAnswerShown(
    (unknownPayload: { name: string } | null) => settings({ unknownPayload }), { name: 'Renamed' }, /changes may have been saved/,
  ))

  it('brings a refused delete into view, but not when its settings are reviewed after', async () => {
    confirmQuestions()
    const form = (deleteFailed: boolean) => settings({ deleteFailed, onDelete: noop })
    const { update } = await open(form(false))
    await fireEvent.changeText(screen.getByLabelText('Portfolio name'), 'Renamed')
    const refuse = async () => {
      await press('Delete portfolio')
      await update(form(false))
      await update(form(true))
    }
    await expectShownEachTime(refuse, /Could not delete the portfolio/)

    await scrollDown()
    await press('Review changes')
    await press('Edit changes')
    expect(screen.getByText(/Could not delete the portfolio/)).toBeOnTheScreen()
    expect(scrollTo).not.toHaveBeenCalled()
    await update(form(false))
    await expectShownEachTime(refuse, /Could not delete the portfolio/)
  })

  it('brings a refused new transaction into view, each time', () => expectAnswerShown(
    (outcome: 'access' | null) => <PortfolioTransactionCreateScreen currencies={currencies} defaultCurrencyId={null} loading={false} metadataError={false} onBack={noop} onCreate={async () => {}} outcome={outcome} palette={themeTokens.colors.light} pending={false} portfolioId={7} transactionTypes={[{ financialTransactionTypeKey: 1, name: 'BUY' }]} />,
    'access', /access/,
  ))

  describe('with activity', () => {
    const row = { amount: 20.25, cashCurrency: null, currency: 'EUR', id: 'transaction:1', itemType: 'TRANSACTION' as const, name: 'Apple', notes: null, portfolioId: 3, portfolioName: 'Broker', quantity: 2.5, split: null, ticker: 'AAPL', timestamp: '2026-07-19T10:00:00.000Z', transactionKey: 41, type: 'BUY', typeLabel: 'Buy', unitPrice: 8.1 }
    const activity = <PortfolioActivityScreen aggregate filters={{}} onApplyFilters={noop} onBack={noop} onDeleteTransaction={forbidden} onEditTransaction={forbidden} onLogout={noop} onRefresh={noop} state={{ status: 'loaded', rows: [row] }} />
    const choose = async (name: string) => {
      await press('Actions for AAPL')
      await fireEvent.press(screen.getByRole('menuitem', { name }))
    }

    it('brings a refused delete into view, each time', async () => {
      confirmQuestions()
      await open(activity)
      await expectShownEachTime(() => choose('Delete'), /no longer have access to change this portfolio/)
    })

    it('brings a refused edit into view, each time', async () => {
      await open(activity)
      await choose('Edit')
      await fireEvent.changeText(screen.getByLabelText('Quantity'), '3')
      await expectShownEachTime(() => press('Save changes'), /no longer have access to change this portfolio/)
    })
  })

  it('brings a refused link to an account into view in its sheet, each time', async () => {
    await open(<FormScrollView><PortfolioLinkSuggestion model={{ portfolios: [{ portfolioKey: 7, name: 'Future' }], accounts: [{ accountKey: 21, accountName: 'Brokerage cash', accountType: 'INVESTMENT', source: 'open_banking' }] }} onDismiss={noop} onSave={async () => ({ status: 'failed', failure: 'access', holder: null })} /></FormScrollView>)
    await press('Link a portfolio')
    await fireEvent.press(screen.getByRole('button', { name: /^Portfolio,/ }))
    await fireEvent.press(screen.getByRole('radio', { name: 'Future' }))
    await fireEvent.press(screen.getByRole('button', { name: /^Account that holds this portfolio,/ }))
    await fireEvent.press(screen.getByRole('radio', { name: 'Brokerage cash' }))
    await fireEvent.press(screen.getByRole('button', { name: /^Does this account/ }))
    await fireEvent.press(screen.getByRole('radio', { name: /^Yes, it includes them/ }))
    await expectShownEachTime(() => fireEvent.press(within(screen.getByTestId('home-portfolio-link-sheet')).getByRole('button', { name: 'Save' })), /access/)
  })
})

describe('an asset', () => {
  const detail = (props: Partial<React.ComponentProps<typeof AssetDetailScreen>>, data = assetDetailFixture()) => <AssetDetailScreen onBack={noop} onRefresh={noop} state={{ status: 'loaded', data }} {...props} />

  it.each([
    ['new one', (outcome: 'access' | null) => <AssetCreateScreen currencies={currencies} loading={false} metadataError={false} onBack={noop} onCreate={async () => {}} outcome={outcome} pending={false} userCurrency="EUR" />],
    ['edit', (outcome: 'access' | null) => <AssetEditScreen onBack={noop} onRetry={noop} onSave={async () => {}} outcome={outcome} pending={false} state={{ status: 'loaded', asset: assetFixture }} />],
    ['valuation', (outcome: 'access' | null) => <ValuationScreen assetName="Family home" currency="EUR" onBack={noop} onSave={async () => {}} outcome={outcome} pending={false} start={null} />],
  ])('brings a refused %s into view, each time', (_name, form) => expectAnswerShown(form, 'access', /can no longer change this asset/))

  it('brings a refused removal of a valuation into view, each time', async () => {
    confirmQuestions()
    await open(detail({ valuationActions: { pending: false, onEdit: noop, onRemove: async () => 'access' } }))
    await expectShownEachTime(async () => {
      await press('Actions for Jan 10, 2025')
      await fireEvent.press(screen.getByRole('menuitem', { name: 'Remove' }))
    }, /can no longer change this asset/)
  })

  it.each(['Archive', 'Delete asset'])('brings a refused %s into view, each time', async (name) => {
    confirmQuestions()
    await open(detail({ manage: { pending: false, onEdit: noop, onSetArchived: async () => 'access', onDelete: async () => 'access' } }))
    await expectShownEachTime(() => press(name), /can no longer change this asset/)
  })
})

describe('a crypto wallet', () => {
  const refused = (kind: CryptoWalletWriteFailure['kind'], addressIndex: number | null = null) => async (): Promise<CryptoWalletWriteFailure> => ({ kind, addressIndex })
  const page = (refuse = refused('access'), pending = false) => {
    const actions: CryptoWalletActions = { chains: ['bitcoin'], pending: false, onToggleToken: refuse, onAddAddress: refuse, onSetLabel: refuse, onRemoveAddress: refuse, onSyncNow: refuse, onUpdateWallet: refuse, onSetArchived: refuse, onDeleteWallet: refuse }
    return <AssetDetailScreen onBack={noop} onRefresh={noop} state={{ status: 'loaded', data: walletDetailFixture() }} wallet={{ ...actions, pending }} />
  }
  const create = async (refuse: () => Promise<CryptoWalletWriteFailure>) => {
    await open(<CryptoWalletCreateScreen chains={['bitcoin']} onBack={noop} onCreate={refuse} pending={false} />)
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Cold storage')
    await fireEvent.changeText(screen.getByLabelText('Address, address 1'), BTC_ADDRESS)
  }
  const noAccess = /can no longer change this wallet/

  it('brings a refused new one into view, each time', async () => {
    await create(refused('access'))
    await expectShownEachTime(() => press('Add wallet'), noAccess)
  })

  it('brings the address that was refused into view, which has the only message, each time', async () => {
    await create(refused('address-invalid', 0))
    await expectShownEachTime(() => press('Add wallet'), /Address/)
    expect(screen.getByText(/not a valid address/)).toBeOnTheScreen()
  })

  it('leaves the page where it is for an address that is wrong while it is typed', async () => {
    await create(refused('access'))
    await scrollDown()
    await fireEvent.changeText(screen.getByLabelText('Address, address 1'), 'bc1')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each(['Sync now', 'Remove Hardware', 'Archive', 'Remove wallet'])('brings a refused %s into view, each time', async (name) => {
    confirmQuestions()
    await open(page())
    await expectShownEachTime(() => press(name), noAccess)
  })

  const add = (address = BTC_ADDRESS) => async () => {
    const sheet = within(screen.getByTestId('wallet-add-address'))
    await fireEvent.changeText(sheet.getByLabelText('Address'), address)
    await fireEvent.press(sheet.getByRole('button', { name: 'Add address' }))
  }
  it.each([
    ['address', refused('access'), BTC_ADDRESS, noAccess],
    ['address with its message under it', refused('address-exists', 0), BTC_ADDRESS, /Address/],
    ['private key', refused('access'), HEX_PRIVATE_KEY, /Address/],
  ])('brings a refused %s into view in its sheet, each time', async (_name, refuse, address, text) => {
    await open(page(refuse))
    await press('Add address')
    await expectShownEachTime(add(address), text)
  })

  it('brings a refused label into view in its sheet, not behind it, each time', async () => {
    await open(page())
    await press('Edit label of Hardware')
    await expectShownEachTime(() => press('Save label'), noAccess)
    expect(screen.queryByTestId('wallet-failure')).toBeNull()
  })

  it("keeps a label's sheet open while it saves, so that a refusal shows there and not on another address", async () => {
    let answer: (failure: CryptoWalletWriteFailure) => void = noop
    const save = () => new Promise<CryptoWalletWriteFailure>((resolve) => { answer = resolve })
    const { update } = await open(page(save))
    await press('Edit label of Hardware')
    await press('Save label')
    await update(page(save, true))
    await closeSheet('Edit label')
    expect(screen.getByRole('header', { name: 'Edit label' })).toBeOnTheScreen()

    await act(async () => answer({ kind: 'access', addressIndex: null }))
    await update(page(save))
    expect(screen.getByText(noAccess)).toBeOnTheScreen()
    await closeSheet('Edit label')
    expect(screen.queryByText(noAccess)).toBeNull()
  })

  it('asks before a changed label is thrown away', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(noop)
    await open(page())
    await press('Edit label of Hardware')
    await fireEvent.changeText(screen.getByLabelText('Label, optional'), 'Savings')
    await closeSheet('Edit label')
    expect(alert).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('header', { name: 'Edit label' })).toBeOnTheScreen()
  })

  it.each(['Archive', 'Remove wallet'])('leaves a refused %s out of the Edit wallet sheet', async (name) => {
    confirmQuestions()
    await open(page())
    await press(name)
    expect(screen.getByTestId('wallet-manage-failure')).toBeOnTheScreen()
    await press('Edit wallet')
    expect(screen.queryByText(noAccess)).toBeNull()
  })

  it('brings a refused edit into view in its sheet, each time', async () => {
    await open(page())
    await press('Edit wallet')
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await expectShownEachTime(() => press('Save'), noAccess)
  })
})

describe('a rule', () => {
  const rule = ruleSchema.parse({ ruleKey: 11, name: 'Corner shop', active: true, match: 'all', stopProcessing: false, conditions: [{ field: 'merchant', operator: 'equals', value: 'Corner shop' }], actions: [{ type: 'set_category', categoryId: 9 }], position: 0, ownerAppuserKey: 2 })
  const edit = async () => {
    mockWrite.mockImplementation(async ({ path }: { path: string }) => {
      if (path.endsWith('/preview')) return { matchCount: 0, changeCount: 0, transactions: [] }
      throw new ApiError('http', 500)
    })
    await open(<RuleEditorSheet onClose={noop} onSaved={noop} rule={rule} seed={null} visible />)
  }

  it('brings a refused save into view with Save, each time', async () => {
    await edit()
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await expectShownEachTime(() => press('Save rule'), /rule could not be saved.*Save rule/)
  })

  it('brings into view that a new one may have been saved, with Save', async () => {
    mockWrite.mockImplementation(async ({ path }: { path: string }) => {
      if (path.endsWith('/preview')) return { matchCount: 0, changeCount: 0, transactions: [] }
      throw new ApiError('network')
    })
    await open(<RuleEditorSheet onClose={noop} onSaved={noop} rule={null} seed={ruleToEditorForm(rule, 'en')} visible />)
    await scrollDown()
    await press('Save rule')
    expect(screen.getByTestId('save-check')).toBeOnTheScreen()
    expectShown(/Save rule/)
  })

  it('brings into view that its fields need a look, with Save, each time', async () => {
    await edit()
    await fireEvent.changeText(screen.getByLabelText('Value for condition 1'), '')
    await expectShownEachTime(() => press('Save rule'), /Something is missing.*Save rule/)
  })
})

it('brings a refused invite into view, each time', () => expectAnswerShown(
  (failure: 'household-full' | null) => <HouseholdJoinScreen joining={false} onCancel={noop} onJoin={noop} onRetry={noop} state={{ status: 'ready', invite: { email: 'test@example.com', householdName: 'Home', inviterName: 'Ana', role: 'member' }, failure }} />,
  'household-full', /household is full/,
))

describe('a refusal in a list is brought into view where the button was pressed', () => {
  it('for a ticker kept on the watchlist, each time', async () => {
    const symbols = ['AAPL', 'MSFT', 'ZZZZ']
    await expectAnswerShown(
      (failedRemoval: string | null) => <WatchlistScreen failedRemoval={failedRemoval} onBack={noop} onRemove={noop} onRetry={noop} onSelectSymbol={noop} removingSymbol={null} state={{ status: 'loaded', rows: symbols.map((symbol) => ({ symbol, quote: null, quoteStatus: 'loading' })) }} />,
      'MSFT', /Could not remove MSFT/,
    )
    expectInOrder('Remove MSFT from watchlist', 'Could not remove MSFT from your watchlist. Try again.', 'Remove ZZZZ from watchlist')
  })

  it('for an account that could not be moved, each time', async () => {
    const accounts = ['Current', 'Savings', 'Travel'].map((accountName, index) => ({ accountId: index + 1, accountName, institutionDisplayName: null, isOwnedByViewer: true, isPrivate: false, source: 'manual' as const, csvImportFormat: null, originalBalance: 1, originalCurrencyCode: 'EUR', primaryCurrencyCode: 'EUR', convertedBalance: 1, refreshedAt: null }))
    await open(<AccountsScreen onCreateAccount={noop} onLogout={noop} onRefresh={noop} onReorderAccounts={forbidden} onSelectAccount={noop} onViewTransactions={noop} state={{ status: 'loaded', data: { accounts, currencyCode: 'EUR' } }} />)
    await press('Reorder')
    await expectShownEachTime(() => press('Move Savings down'), /order could not be saved/)
    expectInOrder('Move Savings down', 'The new order could not be saved.', 'Move Travel up')
  })
})

describe('recurring payments', () => {
  const rows = mapRecurringItems({ items: [
    { ...recurringItemFixture, status: 'candidate', confidenceScore: 80 },
    { ...recurringItemFixture, recurringSeriesKey: 8, displayName: 'Power bill', status: 'dismissed' },
    { ...recurringItemFixture, recurringSeriesKey: 9, displayName: 'Gym' },
  ] })
  const refuse = async () => 'access' as const
  const page = (shownRows = rows) => <RecurringScreen onBack={noop} onConfirm={refuse} onDismiss={refuse} onRefresh={noop} onRestore={refuse} onScan={refuse} onUpdate={refuse} state={{ status: 'loaded', rows: shownRows, summary: mapRecurringSummary(recurringSummaryFixture), refreshing: false }} />
  const message = 'You do not have access to run this action'

  it.each([
    ['Confirm Music service', 'Needs review', 'Upcoming'],
    ['Restore Power bill', 'All recurring payments', 'Mark Gym as not recurring'],
  ])('bring a refused "%s" into view by its button, each time', async (name, before, after) => {
    await open(page())
    await expectShownEachTime(() => press(name), /do not have access/)
    expectInOrder(before, name, message, after)
  })

  it('show a refused dismissal in its question, which covers the page', async () => {
    await open(page())
    await press('Not recurring: Music service')
    await press('Dismiss candidate')
    expect(screen.getAllByText(message)).toHaveLength(1)
    expectInOrder('Dismiss this candidate?', message, 'Keep candidate')
    await press('Keep candidate')
    expect(screen.queryByText(message)).toBeNull()
  })

  it('bring a refused edit into view in the editor, which covers the page, each time', async () => {
    await open(page([rows[2]]))
    await press('Edit details')
    await fireEvent.changeText(screen.getByLabelText('Display name'), 'Climbing')
    await expectShownEachTime(() => press('Save changes'), /do not have access/)
    expect(screen.getAllByText(message)).toHaveLength(1)
    expectInOrder('Edit recurring details', message)
  })

  it('bring a wrong amount into view, each time', async () => {
    await open(page([rows[2]]))
    await press('Edit details')
    await fireEvent.changeText(screen.getByLabelText('Expected amount'), '-1')
    await expectShownEachTime(() => press('Save changes'), /Expected amount/)
  })

  it.each([['Scan again', rows], ['Scan recurring payments', []]])('bring a refused "%s" into view by its button, each time', async (name, shownRows) => {
    await open(page(shownRows))
    await expectShownEachTime(async () => {
      await press(name)
      await press('Start scan')
    }, /do not have access/)
    expectInOrder(name, message)
  })
})

describe('the assistant', () => {
  const assistant = (props: Partial<AssistantScreenProps>) => (
    <AssistantScreen busy={false} consentFailure={null} consentSaving={false} failure={null} input="" loadFailure={null} messages={[]} onApply={noop} onChangeInput={noop} onClose={noop} onDismiss={noop} onEnable={noop} onRetry={noop} onSend={noop} onStop={noop} pendingProposalId={null} provider="hosted" state="chat" {...props} />
  )
  const chat = (failure: 'general' | null) => assistant({
    messages: [
      { id: 1, role: 'assistant', text: 'Two changes.', proposals: [7, 8].map((id) => ({ decision: null, failure: id === 7 ? failure : null, item: { id, title: `Change ${id}`, source: null, expires: 'Expires soon', rows: [], unavailable: null } })) },
    ],
  })
  const chatArea = () => screen.getByTestId('assistant-chat')

  it('brings a refused consent into view, each time', () =>
    expectAnswerShown((consentFailure: 'general' | null) => assistant({ state: 'consent', consentFailure }), 'general', /Couldn't turn on the assistant/))

  it.each(['Apply', 'Dismiss'])('brings a refused "%s" into view under its proposal, each time', async (name) => {
    const { update } = await open(chat(null))
    await expectShownEachTime(async () => {
      await press(`${name}: Change 7`)
      await update(chat(null))
      await update(chat('general'))
    }, /Couldn't save that/)
    expectInOrder('Dismiss: Change 7', "Couldn't save that. Try again.", 'Apply: Change 8')
  })

  it.each([
    ['scrolled on to read', () => fireEvent(chatArea(), 'scrollBeginDrag', {})],
    ['started to type', () => fireEvent.changeText(screen.getByTestId('assistant-input'), 'And')],
  ])('leaves the chat where it is for someone who has %s', async (_name, moveOn) => {
    const { update } = await open(chat(null))
    await scrollDown()
    await press('Apply: Change 7')
    await moveOn()
    await update(chat('general'))
    expect(screen.getByText("Couldn't save that. Try again.")).toBeOnTheScreen()
    expect(shown).toEqual([])
    expect(scrollTo).not.toHaveBeenCalled()
  })
})

describe("a statement import's columns", () => {
  const mapping = { columns: { date: 0, description: 1, amount: 2 }, dateFormat: 'DMY' as const, decimalSeparator: ',' as const, headerRowIndex: 0, invertAmounts: false }
  const columns = (failure: TransactionImportColumnsPhase['failure']) => (
    <TransactionImportColumnsScreen locale="en" onBack={noop} onChooseAnother={noop} onContinue={noop} onMappingChange={noop} onRetryMatch={noop} onRetryRead={noop} state={{ phase: 'columns', fileName: 'january.csv', preview: { ambiguousDateFormat: false, headers: ['Date', 'Text', 'Amount'], invalidRows: 0, mapping, sample: [], source: 'columns', totalRows: 12 }, mapping, matched: mapping, busy: null, failure, unmatched: null }} />
  )

  it.each(['start', 'read'] as const)('bring a refused %s into view, each time', (step) =>
    expectAnswerShown(columns, { step, reason: 'network' }, /Check your connection/))
})
