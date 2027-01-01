import { router } from 'expo-router'
import { act, fireEvent, screen, waitFor } from 'expo-router/testing-library'
import { Alert } from 'react-native'

import { EnableBankingSetupRoute } from '@/features/banking/enable-banking-setup-route'
import { SimplefinConnectRoute } from '@/features/banking/simplefin-connect-route'
import { BudgetMonthRoute } from '@/features/budgets/budget-month-route'
import { HouseholdRoute } from '@/features/household/household-route'
import { PortfolioImportRoute } from '@/features/portfolios/portfolio-import-route'
import { TransactionImportRoute } from '@/features/transactions/transaction-import-route'
import { TransactionOcrRoute } from '@/features/transactions/transaction-ocr-route'
import { ApiError } from '@/lib/api/errors'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'
import { androidBack, openRoute, page, pathname, swipe } from '@/test/real-router'

/** The forms that are not a page's whole content, or hold a key or a file, in the real router. */

const mockSave = jest.fn()
let mockSaving = false
/** A save as `mutate` and `mutateAsync` run it, both through `mockSave`. */
const mockForm = () => ({
  data: undefined,
  isPending: mockSaving,
  mutateAsync: mockSave,
  mutate: (value: unknown, on?: { onSuccess?: (data: unknown) => void; onError?: (error: unknown) => void; onSettled?: () => void }) => {
    void Promise.resolve(mockSave(value)).then(on?.onSuccess, on?.onError).finally(on?.onSettled)
  },
  reset: jest.fn(),
})
const mockOther = { mutateAsync: jest.fn(), mutate: jest.fn(), isPending: false, isError: false, reset: jest.fn() }
const mockRead = (data: unknown) => ({ data, isSuccess: true, isLoading: false, refetch: jest.fn(async () => ({ data })) })
const KEY = '-----BEGIN PRIVATE KEY-----\nc2VjcmV0LWtleQ==\n-----END PRIVATE KEY-----'
const APPLICATION_ID = '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'
const TOKEN = 'test-setup-token'

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined), deleteItemAsync: jest.fn(async () => undefined) }))
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: jest.fn() }))
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: { epochId: 3, principalId: 'person-1' }, signOut: jest.fn(), blockAccess: jest.fn(), sessionStartedAt: async () => new Date().toISOString() }) }))
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://local.example.invalid' }) }))
jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: () => false,
  useEnableBankingSetup: () => ({ retry: jest.fn(), status: 'missing', values: undefined }),
  useStatementImportLimits: () => null,
  useSupportEmail: () => null,
  useWebAppUrl: () => null,
}))
jest.mock('@/lib/privacy/privacy-mode', () => ({ usePrivacyMode: () => ({ hidden: false }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useProfileDemoFlag: () => false }))
jest.mock('@/features/preferences/use-ai-hidden', () => ({ useAiHiddenPreference: () => false }))
jest.mock('@/features/self/use-self-resource', () => ({ useProfile: () => mockRead({ profile: { emailAddress: 'ana@example.test' } }) }))
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockRead({ currencyCode: 'EUR', accounts: [{ accountKey: 7, accountName: 'Everyday', accountFinancialInstitutionKey: null, accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } }, appuserCurrencyBalance: 0, currencyKey: { code: 'EUR' }, balance: 0, isOwnedByViewer: true, isPrivate: false, refreshedAt: null, source: 'manual' }] }) }))
jest.mock('@/features/goals/use-goals', () => ({ useGoals: () => mockRead(undefined) }))

jest.mock('@/features/household/use-household', () => ({ useHousehold: () => mockRead({ viewerAppuserKey: 1, maxMembers: 6, pendingInvites: [], members: [{ appuserKey: 1, emailAddress: 'ana@example.test', firstName: 'Ana', role: 'owner' }] }) }))
jest.mock('@/features/household/use-household-members', () => ({ useHouseholdMembers: () => ({ ...jest.requireActual('@/features/household/member-attribution').NO_HOUSEHOLD_MEMBERS, roleKnown: true, refetch: jest.fn(), readOnly: false, viewerRole: 'owner' }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/features/household/use-invite-household-member', () => ({ useInviteHouseholdMember: () => mockForm() }))
jest.mock('@/features/household/use-household-invite-actions', () => ({ useHouseholdInviteActions: () => ({ resend: mockOther, revoke: mockOther }) }))
jest.mock('@/features/household/use-remove-household-member', () => ({ useRemoveHouseholdMember: () => mockOther }))
jest.mock('@/features/household/use-household-member-role', () => ({ useHouseholdMemberRole: () => ({ changeRole: mockOther, transferOwnership: mockOther }) }))

jest.mock('@/features/banking/use-connect-simplefin', () => ({ ...jest.requireActual('@/features/banking/use-connect-simplefin'), useConnectSimplefin: () => mockForm() }))
jest.mock('@/features/banking/use-enable-banking-setup', () => ({
  useEnableBankingCredential: () => mockRead({ applicationId: null, status: 'pending', pending: { expiresAt: '2099-12-03T10:00:00.000Z' } }),
  useSaveEnableBankingCredential: () => mockForm(),
  useActivateEnableBankingCredential: () => mockForm(),
  useCreateEnableBankingCertificate: () => mockOther,
  useEmailBankKeySetupLink: () => mockOther,
  useInvalidateEnableBankingCredential: () => jest.fn(),
}))

jest.mock('@/features/budgets/first-budget-push-offer', () => ({ FirstBudgetPushOffer: () => null }))
jest.mock('@/features/budgets/use-budget-month', () => ({ useBudgetMonth: () => {
  const { budgetFixture, parentRow, rolloverChildRow } = jest.requireActual<typeof import('@/features/budgets/test-fixtures')>('@/features/budgets/test-fixtures')
  return mockRead({ budget: { ...budgetFixture, categories: [parentRow, rolloverChildRow(0), rolloverChildRow(0, { category_key: 12, child_category_name: 'Lunch' })] }, hasNextMonth: true, hasPreviousMonth: true, rolloverComplete: true })
} }))
jest.mock('@/features/budgets/use-budget-year', () => ({ useBudgetYear: () => mockRead(undefined) }))
jest.mock('@/features/budgets/use-budget-suggestions', () => ({ useBudgetSuggestions: () => mockRead(undefined) }))
jest.mock('@/features/budgets/use-budget-category-mutation', () => ({ ...jest.requireActual('@/features/budgets/use-budget-category-mutation'), useBudgetCategoryMutation: () => mockForm() }))
jest.mock('@/features/budgets/use-budget-category-delete-mutation', () => ({ ...jest.requireActual('@/features/budgets/use-budget-category-delete-mutation'), useBudgetCategoryDeleteMutation: () => mockOther }))

jest.mock('@/features/transactions/use-manual-transaction-metadata', () => ({ useManualTransactionMetadata: () => ({ types: mockRead({ transactionTypes: [{ transactionTypeKey: 3, name: 'card_payment' }] }), currencies: mockRead({ currencies: [{ currencyKey: 2, code: 'EUR', description: null }] }) }) }))
jest.mock('@/features/auth/use-resend-verification-email', () => ({ useResendVerificationEmail: () => mockOther }))
jest.mock('@/features/transactions/use-transaction-ocr', () => ({ useTransactionOcr: () => {
  const { useState } = jest.requireActual<typeof import('react')>('react')
  const scan = { transactionOcrImportId: 5, transactionInfo: { settlementAmount: 12.5, settlementCurrencyId: 2, transactionDate: '2026-07-18T10:00:00.000Z', transactionMerchantId: 9, transactionMerchantName: 'Corner shop' } }
  const [state, setState] = useState<object>({ phase: 'review', scan })
  return {
    state: mockSaving ? { phase: 'confirming', scan } : state,
    confirm: async (input: unknown) => {
      try {
        await mockSave(input)
        setState({ phase: 'succeeded' })
      } catch { setState({ phase: 'review', scan, confirmError: 'network', mayBeSaved: true }) }
    },
  }
} }))
jest.mock('@/features/transactions/transaction-import-resume', () => ({ useTransactionImportResume: () => ({ checking: false, pending: null, remember: jest.fn(), forget: jest.fn() }) }))
jest.mock('@/features/transactions/use-transaction-import', () => ({ useTransactionImport: () => {
  const { useState } = jest.requireActual<typeof import('react')>('react')
  const matched = { columns: { date: 0, description: 1, amount: 2 }, dateFormat: 'DMY', decimalSeparator: ',', headerRowIndex: 0, invertAmounts: false }
  const [mapping, changeMapping] = useState<object>(matched)
  const [phase, setPhase] = useState('columns')
  const preview = { ambiguousDateFormat: false, headers: ['Booked', 'Text', 'Value', 'Note'], invalidRows: 0, mapping, sample: [], source: 'none', totalRows: 3 }
  return { state: phase === 'idle' ? { phase } : { phase, fileName: 'a.csv', preview, mapping, matched, busy: mockSaving ? 'starting' : null, failure: null, unmatched: null }, changeMapping, reset: () => setPhase('idle') }
} }))
jest.mock('@/features/portfolios/portfolio-ticker-search-field', () => ({ PortfolioTickerSearchField: () => null }))
jest.mock('@/features/portfolios/use-portfolio-import', () => ({
  usePortfolioImportExistingAssets: () => [],
  usePortfolioImport: () => {
    const { useState } = jest.requireActual<typeof import('react')>('react')
    const matched = { columnMapping: { transactionDate: 'Date', quantity: 'Units' } }
    const [phase, setPhase] = useState('columns')
    return { state: { phase, columns: ['Date', 'Units', 'Price'], initial: matched, matched, canAskAi: false }, resolvingAssetGroups: mockSaving, reset: () => setPhase('idle') }
  },
}))

const type = (label: string, text: string) => () => fireEvent.changeText(screen.getByLabelText(label), text)
const press = (name: string | RegExp, index = 0) => fireEvent.press(screen.getAllByRole('button', { name })[index]!)
const pick = (field: RegExp, option: string) => async () => {
  await press(field)
  await fireEvent.press(screen.getByRole('radio', { name: option }))
}
/** A row's "…" menu, and the entry called `entry`. */
async function budgetMenu(row: string, entry: string) {
  const alert = jest.spyOn(Alert, 'alert').mockImplementationOnce((_title, _message, buttons) => buttons?.find(({ text }) => text === entry)?.onPress?.())
  await press(`Actions for ${row}`)
  alert.mockRestore()
}

type Form = Readonly<{
  form: string
  url: string
  /** The page's own way out. */
  back: string
  ready?: () => Promise<unknown>
  change: () => Promise<unknown>
  undo: () => Promise<unknown>
}>
const household: Form = { form: 'a household invite', url: '/settings/household', back: 'Back', change: type('Email', 'rui@example.test'), undo: type('Email', '') }
const simplefin: Form = { form: 'a SimpleFIN token', url: '/more/banking/simplefin/connect', back: 'Back to bank connections', change: type('Setup token', TOKEN), undo: type('Setup token', '') }
const applicationId: Form = { form: 'an application ID', url: '/more/banking/connect', back: 'Finish later', change: type('Application ID', APPLICATION_ID), undo: type('Application ID', '') }
const ownKey: Form = { form: 'a key from a file', url: '/more/banking/connect', back: 'Back to bank connections', ready: async () => { await press('Other options'); await press('I already have a key') }, change: type('Private key', KEY), undo: type('Private key', '') }
const category: Form = { form: "a budget's category", url: '/budgets/7/2026/7', back: 'Back', ready: () => budgetMenu('Rent', 'Edit Rent budget'), change: type('Amount per occurrence', '137'), undo: type('Amount per occurrence', '100') }
const receipt: Form = { form: 'a scanned receipt', url: '/accounts/transactions/scan', back: 'Back', change: type('Merchant', 'Bakery'), undo: type('Merchant', 'Corner shop') }
const statement: Form = { form: "a statement's columns", url: '/accounts/transactions/import', back: 'Back', change: pick(/^Description,/, 'Note'), undo: pick(/^Description,/, 'Text') }
const portfolioFile: Form = { form: "a portfolio file's columns", url: '/portfolio/7/import', back: 'Back to portfolio', change: pick(/^Quantity,/, 'Price'), undo: pick(/^Quantity,/, 'Units') }
const forms = [household, simplefin, applicationId, ownKey, category, receipt, statement, portfolioFile]

function BankKeySetup() {
  return <EnableBankingSetupRoute sharedUnavailable={false} returnHref="/more/banking/connect?entry=settings" onBack={() => router.back()} onChooseManual={() => router.replace('/accounts')} onActivated={() => router.replace('/accounts')} onStepShown={jest.fn()} />
}

const isOpenAt = (url: string) => () => pathname() === url

async function open({ url, ready }: Form) {
  const i18n = await openRoute({
    'accounts/index': page('Accounts page'),
    'accounts/transactions/import': TransactionImportRoute,
    'accounts/transactions/scan': TransactionOcrRoute,
    'budgets/index': page('Budgets'),
    'budgets/[budgetId]/[year]/index': page('Year'),
    'budgets/[budgetId]/[year]/[month]': BudgetMonthRoute,
    'more/banking/connect': BankKeySetup,
    'more/banking/index': page('Connections'),
    'more/banking/simplefin/connect': SimplefinConnectRoute,
    'portfolio/[portfolioId]/index': page('Portfolio page'),
    'portfolio/[portfolioId]/import': PortfolioImportRoute,
    'settings/household': HouseholdRoute,
  }, url)
  // The bank key setup reads the session's age first.
  await waitFor(() => expect(screen.queryByTestId('bank-setup-loading')).toBeNull())
  await ready?.()
  expect(isOpenAt(url)()).toBe(true)
  return i18n
}
const back = (form: Form) => () => press(form.back)

beforeEach(() => { mockSave.mockReset().mockResolvedValue({}); mockSaving = false; jest.mocked(captureAnalyticsEvent).mockClear() })

describe.each(forms)('leaving $form', (form) => {
  it.each([
    ['the swipe back', () => swipe],
    ['its own way back', back],
    ['Android Back', () => androidBack],
  ])('asks once through %s', async (_way, leave) => {
    await open(form)
    await form.change()
    await expectAskedBeforeClosing(leave(form), isOpenAt(form.url))
  })

  it.each([['untouched', false], ['changed back', true]])('closes at once %s', async (_state, changed) => {
    await open(form)
    if (changed) {
      await form.change()
      await form.undo()
    }
    await expectClosedAtOnce(back(form), isOpenAt(form.url))
  })

  it('stays without asking while its save runs', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockReset()
    await open(form)
    mockSaving = true
    await form.change()
    await swipe()
    await androidBack()
    await press(form.back)
    expect(isOpenAt(form.url)()).toBe(true)
    expect(alert).not.toHaveBeenCalled()
  })
})

describe('after a save', () => {
  it.each([
    ['an invite', household, 'Send invite'],
    ['a budget category', category, 'Save category budget'],
  ])('leaves at once after %s, which stays on the page', async (_form, form, save) => {
    await open(form)
    await form.change()
    await press(save)
    expect(mockSave).toHaveBeenCalledTimes(1)
    // The category's editor closes; the invite's field is ready for the next one.
    expect(screen.queryByLabelText('Amount per occurrence')).toBeNull()
    await expectClosedAtOnce(back(form), isOpenAt(form.url))
  })

  it.each([
    ['a SimpleFIN token', simplefin, 'Connect'],
    ['a key from a file', { ...ownKey, change: async () => { await ownKey.change(); await applicationId.change() } }, 'Test & Save'],
    ['an application ID', applicationId, 'Activate'],
  ])('goes on after %s without asking', async (_form, form, save) => {
    await open(form)
    await form.change()
    await expectClosedAtOnce(() => press(save), isOpenAt(form.url))
    expect(mockSave).toHaveBeenCalledTimes(1)
  })

  it('leaves a receipt at once when it was added, and when it may have been, until a field changes again', async () => {
    const fill = async () => { await pick(/^Account,/, 'Everyday')(); await press(/^Type,/); await fireEvent.press(screen.getAllByRole('radio')[0]!) }
    await open(receipt)
    await fill()
    await press('Confirm and record')
    await expectClosedAtOnce(swipe, isOpenAt(receipt.url))

    mockSave.mockRejectedValue(new ApiError('network'))
    await open(receipt)
    await fill()
    await press('Confirm and record')
    await expectClosedAtOnce(swipe, isOpenAt(receipt.url))

    await open(receipt)
    await fill()
    await press('Confirm and record')
    await receipt.change()
    await expectAskedBeforeClosing(swipe, isOpenAt(receipt.url))
  })

  it('leaves an invite at once when it may have been sent, and asks when it was refused', async () => {
    mockSave.mockRejectedValue(new ApiError('network'))
    await open(household)
    await household.change()
    await press('Send invite')
    await expectClosedAtOnce(swipe, isOpenAt(household.url))

    mockSave.mockRejectedValue(new ApiError('http', 400))
    await open(household)
    await household.change()
    await press('Send invite')
    await expectAskedBeforeClosing(swipe, isOpenAt(household.url))
  })
})

describe('what takes the form\'s place on the page', () => {
  const amount = () => screen.queryByLabelText('Amount per occurrence')
  it('asks before another category, or Cancel, closes a changed one', async () => {
    await open(category)
    await category.change()
    await expectAskedBeforeClosing(() => press('Cancel'), () => amount() !== null)
    await category.ready?.()
    await category.change()
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.find(({ text }) => text === 'Edit Lunch budget')?.onPress?.())
    await press('Actions for Lunch')
    expect(alert.mock.lastCall?.[1]).toBe('Your unsaved changes will be lost.')
    expect(screen.queryByLabelText('Budget editor for Rent')).not.toBeNull()
    await act(async () => alert.mock.lastCall?.[2]?.find(({ style }) => style === 'destructive')?.onPress?.())
    expect(screen.queryByLabelText('Budget editor for Rent')).toBeNull()
    expect(screen.queryByLabelText('Budget editor for Lunch')).not.toBeNull()
    alert.mockRestore()
  })

  it('asks before another month, which asks for its own changes', async () => {
    await open(category)
    await category.change()
    await expectAskedBeforeClosing(() => press('Next month'), isOpenAt(category.url))
    expect(pathname()).toBe('/budgets/7/2026/8')
    await category.ready?.()
    await category.change()
    await expectAskedBeforeClosing(swipe, isOpenAt('/budgets/7/2026/8'))
  })

  it.each([
    ["another file than a statement whose columns were changed", statement, 'Choose another file', () => screen.queryByText('a.csv') !== null],
    ['a new start than a portfolio file whose columns were changed', portfolioFile, 'Start over', () => screen.queryByRole('button', { name: 'Save mapping' }) !== null],
    ['the steps than a key that was entered', ownKey, 'Back', () => screen.queryByLabelText('Private key') !== null],
  ])('asks before %s', async (_what, form, button, isShown) => {
    await open(form)
    await form.change()
    await expectAskedBeforeClosing(() => press(button), isShown)
    expect(isOpenAt(form.url)()).toBe(true)
  })

  it('asks before an account by hand takes over from a started bank key', async () => {
    await open(applicationId)
    await applicationId.change()
    await expectAskedBeforeClosing(async () => { await press('Other options'); await press(/manually/) }, isOpenAt(applicationId.url))
  })
})

it.each([
  [KEY, ownKey],
  [TOKEN, simplefin],
])('tells nobody what the secret was when it asks', async (secret, form) => {
  const alert = jest.spyOn(Alert, 'alert').mockReset()
  const logs = (['log', 'info', 'warn', 'error'] as const).map((level) => jest.spyOn(console, level).mockImplementation(() => undefined))
  await open(form)
  await form.change()
  await swipe()
  expect(alert).toHaveBeenCalledTimes(1)
  const store = jest.requireMock<{ setItemAsync: jest.Mock }>('expo-secure-store')
  const said = JSON.stringify([alert.mock.calls, jest.mocked(captureAnalyticsEvent).mock.calls, store.setItemAsync.mock.calls, ...logs.map((log) => log.mock.calls)])
  expect(said).not.toContain(secret.split('\n').find((line) => !line.startsWith('-')) ?? secret)
  for (const log of logs) log.mockRestore()
  alert.mockRestore()
})
