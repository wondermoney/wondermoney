import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Alert, Dimensions, ScrollView, Text, View } from 'react-native'
import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

import { longestWordWidth } from '@/components/ui/text-width'
import { AccountEditScreen } from '@/features/accounts/account-edit-screen'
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
import { LoanEditScreen } from '@/features/loans/loan-edit-screen'
import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

jest.mock('expo-router', () => ({ ...jest.requireActual('expo-router'), useIsFocused: () => true }))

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
const open = async (node: React.ReactElement, locale = 'en') => {
  const i18n = await initMobileI18n(locale)
  const wrapped = (child: React.ReactElement) => <I18nextProvider i18n={i18n}>{child}</I18nextProvider>
  const view = await render(wrapped(node))
  return { i18n, update: (next: React.ReactElement) => view.rerender(wrapped(next)) }
}
/** Scrolls every page and sheet that is open to where its Save is. */
const scrollDown = async () => {
  const found = screen.root!.queryAll((node) => typeof node.props.onScroll === 'function')
  expect(found.length).toBeGreaterThan(0)
  for (const scroller of found) {
    await fireEvent(scroller, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 375, height: PAGE.height } } })
    await fireEvent(scroller, 'scroll', { nativeEvent: { contentOffset: { x: 0, y: SCROLLED } } })
  }
  scrollTo.mockClear()
  shown = []
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }))
const expectShown = (text: RegExp) => {
  expect(shown).toEqual([expect.stringMatching(text)])
  expect(scrollTo.mock.calls).toEqual([[{ y: MESSAGE.y - MARGIN, animated: true }]])
}

const rollover = mapBudget({ ...budgetFixture, categories: [parentRow, { ...rolloverChildRow(0), category_adjustment: -30 }] }, fixtureT)
const month = (props: Partial<React.ComponentProps<typeof BudgetMonthScreen>>, budget = rollover) => (
  <BudgetMonthScreen onBack={noop} onNext={noop} onPrevious={noop} onRetry={noop} state={{ status: 'loaded', budget, hasPrevious: true, hasNext: true }} {...props} />
)
const category = rollover.categories[0].children[0].name

describe("a refused save in a budget's category editor", () => {
  const tooMuch = () => Promise.reject(new ApiError('http', 400, { serverCode: 'budget_adjustment_over_left' }))
  const edit = async (onSave = tooMuch) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find(({ text }) => text?.startsWith('Edit'))?.onPress?.() })
    await open(month({ onSaveCategory: onSave }))
    await press(`Actions for ${category}`)
    alert.mockRestore()
    await fireEvent.changeText(screen.getByLabelText('Adjustment this month'), '500')
    await scrollDown()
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
    await edit()
    const button = () => screen.getByRole('button', { name: 'Save category budget' })
    expect(button()).toHaveTextContent('Save')
    await screen.rerender(<I18nextProvider i18n={await initMobileI18n('en')}>{month({ categoryPending: true, onSaveCategory: tooMuch })}</I18nextProvider>)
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
    return <GoalDetailScreen accountContext={{ status: 'loaded', accounts: [{ accountId: 55, name: 'Savings account' }] }} goalWriteUnknown={false} isGoalWriteBlocked={() => false} mutationPending={false} onArchive={refuse} onAssign={refuse} onBack={noop} onLinkAccount={refuse} onLoadMore={noop} onLogout={noop} onMoveOut={refuse} onRefresh={noop} onSaveMetadata={refuse} onUnlinkAccount={refuse} state={{ status: 'loaded', data: { goal: shownGoal, activities: [], totalActivities: 0 }, activityStatus: 'loaded', hasMore: false }} {...props} />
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
