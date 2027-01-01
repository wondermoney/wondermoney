import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { QueryClient, QueryClientProvider, type QueryKey, useQuery } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { type ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { Button } from '@/components/ui/button'
import { type ApiClient, createApiClient, type HttpResponse, REQUEST_KEY_HEADER } from '@/lib/api/client'
import { createSessionOperationScope } from '@/lib/auth/session-operation-scope'
import { initMobileI18n } from '@/lib/i18n'

import { useCreateOfflineAccount } from './accounts/use-create-offline-account'
import { BudgetIncomeRoute } from './budgets/budget-income-route'
import { BudgetMoveProvider, useBudgetMove } from './budgets/budget-move'
import { mapBudget } from './budgets/budgets-view-model'
import { budgetFixture, fixtureT, parentRow, rolloverChildRow } from './budgets/test-fixtures'
import { useBudgetCategoryMutation } from './budgets/use-budget-category-mutation'
import { useBudgetMonth } from './budgets/use-budget-month'
import { useCreateBudget } from './budgets/use-create-budget'
import { categoriesKey } from './categories/use-categories'
import { useCategoryWrite } from './categories/use-category-write'
import { ExpenseGroupDetailScreen } from './expense-groups/expense-group-detail-screen'
import { ExpenseGroupCreateRoute } from './expense-groups/expense-groups-routes'
import { RecordSettlementScreen } from './expense-groups/record-settlement-screen'
import { groupFixture } from './expense-groups/test-fixtures'
import { FundFromGoalScreen } from './goals/fund-from-goal-screen'
import { goalActivityKey } from './goals/query-keys'
import { goalFixture } from './goals/test-fixtures'
import { useCreateGoal } from './goals/use-create-goal'
import { useGoalMutations } from './goals/use-goal-mutations'
import { InstallmentPlanCreateRoute } from './installments/installment-plan-create-route'
import { LoanCreateRoute } from './loans/loan-create-route'
import { loanHistoryKey } from './loans/query-keys'
import { useLoanMetadataMutation } from './loans/use-loan-metadata-mutation'
import { AssetCreateRoute, CryptoWalletCreateRoute } from './manual-assets/asset-routes'
import { BTC_ADDRESS } from './manual-assets/test-fixtures'
import { PortfolioTransactionCreateRoute } from './portfolios/portfolio-transaction-create-route'
import { useCreatePortfolio } from './portfolios/use-create-portfolio'
import { RuleEditorSheet } from './rules/rule-editor-sheet'
import { seedRuleFromTransaction } from './rules/rules-view-model'
import { transactionFixture } from './transactions/test-fixtures'
import { mapTransactions } from './transactions/transactions-view-model'
import { useCreateManualTransaction } from './transactions/use-create-manual-transaction'

/*
 * Everything in the app that adds something each time it is sent, with its own hooks and only the
 * network faked. A form that forgets the key, sends something else the second time (the time of the
 * press, say) or keeps the key after it was closed fails here, and so does a new one that is missing.
 */

const EPOCH = 8
let mockApiClient: ApiClient
let mockParams: Record<string, string> = {}
jest.mock('expo-router', () => ({
  Redirect: () => null,
  useIsFocused: () => true,
  useLocalSearchParams: () => mockParams,
  usePreventRemove: () => jest.fn(),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() }),
}))
jest.mock('@/components/providers/product-runtime-provider', () => {
  const useProductRuntime = () => ({ runtime: { epochId: 8, apiClient: mockApiClient }, blockAccess: jest.fn() })
  return { useOptionalProductRuntime: useProductRuntime, useProductRuntime }
})
jest.mock('@/components/providers/server-switch-provider', () => ({ useServerSwitch: () => ({ apiBaseUrl: 'https://local.example.invalid' }) }))
// What the forms only choose from.
const mockCurrencies = [{ currencyKey: 1, code: 'EUR', description: 'Euro' }]
const mockLoaded = (data: unknown) => ({ data, isError: false, isFetching: false, isLoading: false, isPending: false, isSuccess: true, refetch: jest.fn() })
jest.mock('@/features/accounts/use-accounts', () => ({ useAccounts: () => mockLoaded({ accounts: [], currencyCode: 'EUR' }) }))
jest.mock('@/features/accounts/use-account', () => ({ useAccount: () => mockLoaded({ account: { currencyKey: { code: 'EUR' } } }) }))
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: 'allowed', refetch: jest.fn() }) }))
jest.mock('@/features/household/use-household', () => ({ useHousehold: () => mockLoaded({ viewerAppuserKey: 1, members: [{ appuserKey: 1, role: 'owner' }] }) }))
jest.mock('@/features/navigation/demo-banner', () => ({ useIsDemoAccount: () => false, useProfileDemoFlag: () => false }))
jest.mock('@/features/loans/use-loan-currencies', () => ({ useLoanCurrencies: () => mockLoaded({ currencies: mockCurrencies }) }))
jest.mock('@/features/manual-assets/use-manual-assets', () => ({ useManualAsset: () => mockLoaded(undefined), useManualAssets: () => mockLoaded(undefined) }))
jest.mock('@/features/markets/use-ticker-search', () => ({
  useTickerSearch: (term: string) => mockLoaded(term.trim() ? { results: [{ symbol: 'AAPL', exchange: 'NASDAQ', name: 'Apple Inc.', currency: 'EUR', type: 'Common Stock' }] } : undefined),
}))
jest.mock('@/features/portfolios/use-held-certificates', () => ({ useHeldCertificates: () => ({ certificates: [], isUnavailable: false }) }))
jest.mock('@/features/portfolios/use-portfolio-currencies', () => ({ usePortfolioCurrencies: () => mockLoaded({ currencies: mockCurrencies }) }))
jest.mock('@/features/portfolios/use-portfolio-metadata', () => ({ usePortfolioMetadata: () => mockLoaded({ portfolio: { currencyKey: { code: 'EUR' } } }) }))
jest.mock('@/features/portfolios/use-portfolio-transaction-types', () => ({ usePortfolioTransactionTypes: () => mockLoaded({ transactionTypes: [{ financialTransactionTypeKey: 1, name: 'BUY' }, { financialTransactionTypeKey: 2, name: 'SELL' }] }) }))
jest.mock('@/features/portfolios/use-redemption-estimate', () => ({ useRedemptionEstimate: () => ({ estimate: null, isFetching: false, isUnsupported: false }) }))
jest.mock('@/lib/server/use-instance', () => ({
  ...jest.requireActual('@/lib/server/use-instance'),
  useConfirmedFeature: () => false,
  useCryptoWalletChains: () => ['bitcoin'],
}))

/** Rent is 20 over its plan and Lunch has 35 left. */
const month = { ...budgetFixture, categories: [parentRow, rolloverChildRow(0), rolloverChildRow(0, { category_key: 12, child_category_name: 'Lunch', category_amount: 65 })], incomes: [] }

/** What the lists answer: nothing of what the forms add is there. Anything else is a 404. */
const READS: Record<string, unknown> = {
  '/v1/installment-plans': { installmentPlans: [] },
  '/v1/budget/7/2026/7': { budget: month, completeness: { currencyCode: 'EUR', isComplete: true, unconvertedTransactions: 0 }, hasNextMonth: false, hasPreviousMonth: false, rolloverComplete: true },
  '/v1/expense-groups': { groups: [] },
  '/v1/expense-groups/4': { group: groupFixture },
  '/v1/expense-groups/4/settlements': { settlements: [] },
  '/v1/goals': { goals: [goalFixture] },
  '/v1/goals/3/activity': { activities: [], limit: 25, offset: 0, total: 0 },
  '/v1/loan': { loans: [] },
  '/v1/manual-assets': { assets: [], summary: { currencyCode: 'EUR', isComplete: true, totalValue: 0, unconvertedAssets: 0, unconvertedCurrencies: [] } },
  '/v1/portfolio/5/transactions': { total: 0, transactions: [] },
  '/v1/rule': { rules: [] },
}

type Sent = Readonly<{ path: string; key?: string; body: string }>
/** A server on which every save of `path` gets lost, or fails there. */
const serve = (path: string, fails = false) => {
  const sent: Sent[] = []
  const unanswered: string[] = []
  mockApiClient = createApiClient({
    transport: {
      request: async ({ body, headers, method, path: full }): Promise<HttpResponse> => {
        const asked = full.split('?')[0]!
        if (method === 'POST' && asked === path) {
          sent.push({ path: asked, key: headers[REQUEST_KEY_HEADER], body: JSON.stringify(body) })
          if (fails) return { status: 500, body: { error: 'Internal error', code: 'internal_error' } }
          throw new TypeError('The network connection was lost.')
        }
        if (method === 'GET' && READS[asked]) return { status: 200, body: READS[asked] }
        unanswered.push(`${method} ${asked}`)
        return { status: 404, body: { error: 'Not found', code: 'not_found' } }
      },
    },
    operationScope: createSessionOperationScope(),
    authRecovery: {
      getTokenSnapshot: async () => ({ status: 'available', snapshot: { accessToken: 'token', tokenGeneration: 0 } }),
      refreshAfterUnauthorized: async () => ({ status: 'unavailable' }),
      recoverTrustedUnauthorized: async () => ({ status: 'auth-session' }),
    },
  })
  return { sent, unanswered }
}

const newCache = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
const show = async (form: ReactElement | null, queryClient = newCache()) => {
  const i18n = await initMobileI18n('en')
  const page = (shown: ReactElement | null) => (
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <QueryClientProvider client={queryClient}><I18nextProvider i18n={i18n}>{shown}</I18nextProvider></QueryClientProvider>
    </SafeAreaProvider>
  )
  const view = await render(page(form))
  return { queryClient, showing: (next: ReactElement | null) => view.rerender(page(next)) }
}
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value)
const press = async (name: string | RegExp) => { await fireEvent.press(await screen.findByRole('button', { name })) }
const pressLast = (name: string | RegExp) => fireEvent.press(screen.getAllByRole('button', { name }).at(-1)!)
const choose = async (field: RegExp, option: string) => {
  await press(field)
  await fireEvent.press(screen.getByRole('radio', { name: option }))
}

const noop = () => undefined
const GroupDetail = () => (
  <ExpenseGroupDetailScreen
    candidates={[]}
    canWrite
    categories={new Map()}
    currencies={[]}
    onBack={noop}
    onLeave={noop}
    onRefresh={async () => undefined}
    state={{ status: 'loaded', group: groupFixture, balances: null, balancesFailed: false, expenses: null, expensesFailed: false, settlements: null, settlementsFailed: false, refreshing: false }}
  />
)

/** The month's page around its move sheet, with the page's own hooks. */
function MonthWithMove() {
  const query = useBudgetMonth(7, 2026, 7)
  const mutation = useBudgetCategoryMutation()
  return (
    <BudgetMoveProvider
      budget={query.data ? mapBudget(query.data.budget, fixtureT) : null}
      offered
      onMove={async (move) => { await mutation.mutateAsync({ budgetId: 7, year: 2026, month: 7, move }) }}
      onReadAgain={async () => {
        const { data } = await query.refetch()
        return data ? mapBudget(data.budget, fixtureT) : null
      }}
      pending={mutation.isPending || query.isRefreshing}
    >
      <MoveButton />
    </BudgetMoveProvider>
  )
}
function MoveButton() {
  const open = useBudgetMove(11)
  return open ? <Button label="Cover Rent" onPress={open} /> : null
}

type FormCase = Readonly<{
  form: () => ReactElement
  params?: Record<string, string>
  /** Everything up to the button, from when the form is opened. */
  fill: () => Promise<unknown>
  submit: string | RegExp
  path: string
  /** Closes a form that stays mounted under its sheet; without it the whole form goes. */
  close?: () => Promise<unknown>
}>

/** The forms that say what became of a lost save and can send it again. */
const FORMS: Record<string, FormCase> = {
  'a loan': {
    form: () => <LoanCreateRoute />,
    fill: async () => { await type('Name', 'Car loan'); await type('Opening principal balance', '9000') },
    submit: /^(Add|Create|Save)/,
    path: '/v1/loan',
  },
  'an installment plan': {
    form: () => <InstallmentPlanCreateRoute />,
    params: { accountId: '7' },
    fill: async () => {
      await type('Total', '100')
      await type('Description', 'Laptop')
      await type('Purchase date', '2026-07-01')
      await type('Installments', '3')
    },
    submit: 'Create plan',
    path: '/v1/installment-plans',
  },
  'a trade': {
    form: () => <PortfolioTransactionCreateRoute />,
    params: { portfolioId: '5' },
    fill: async () => {
      await fireEvent.press(screen.getByRole('tab', { name: 'Buy' }))
      await type('Asset', 'aapl')
      await press('Apple Inc., AAPL, NASDAQ, EUR')
      await type('Quantity', '10')
      await type('Unit price', '150.25')
      await type('Transaction date', '2026-07-01')
    },
    submit: 'Add transaction',
    path: '/v1/portfolio/5/transaction',
  },
  'an asset': {
    form: () => <AssetCreateRoute />,
    fill: async () => {
      await type('Name', 'Car')
      await type('Current value', '18000')
      await choose(/^Currency,/, 'EUR · Euro')
    },
    submit: 'Add asset',
    path: '/v1/manual-assets',
  },
  'a crypto wallet': {
    form: () => <CryptoWalletCreateRoute />,
    fill: async () => { await type('Name', 'Cold storage'); await type('Address, address 1', BTC_ADDRESS) },
    submit: 'Add wallet',
    path: '/v1/manual-assets/crypto-wallets',
  },
  'an expense group': {
    form: () => <ExpenseGroupCreateRoute />,
    fill: () => type('Name', 'Lisbon trip'),
    submit: /^(Create|Save)/,
    path: '/v1/expense-groups',
  },
  'a person of a group': {
    form: GroupDetail,
    fill: async () => { await fireEvent.press(screen.getAllByRole('button', { name: 'Add person' })[0]!); await type('Name', 'Maria') },
    submit: 'Add person',
    path: '/v1/expense-groups/4/members',
    close: () => pressLast('Close'),
  },
  'a settlement': {
    form: () => <RecordSettlementScreen group={groupFixture} locale="en" onClose={noop} prefill={{ fromMemberKey: 3, toMemberKey: 1, amount: 20, currencyCode: 'EUR' }} />,
    fill: async () => undefined,
    submit: /^(Save|Record)/,
    path: '/v1/expense-groups/4/settlements',
  },
  'a payment from a goal': {
    form: () => <FundFromGoalScreen locale="en" onClose={noop} onOpenGoals={noop} transaction={mapTransactions({ transactions: [{ ...transactionFixture, settlementAmount: -50, appuserSettlementAmount: -50 }] })[0]!} />,
    fill: async () => { await screen.findByLabelText('Amount'); await type('Amount', '20') },
    submit: 'Fund transaction',
    path: '/v1/goals/3/fund-transaction',
  },
  'a rule': {
    form: () => <RuleEditorSheet onClose={noop} onSaved={noop} rule={null} seed={seedRuleFromTransaction({ merchant: 'Corner shop', description: null, categoryId: 9 })} visible />,
    fill: async () => undefined,
    submit: /^(Save|Create)/,
    path: '/v1/rule',
  },
  "a budget's income": {
    form: () => <BudgetIncomeRoute />,
    params: { budgetId: '7', year: '2026', month: '7' },
    fill: async () => {
      await waitFor(() => screen.getByLabelText('Income name'))
      await type('Income name', 'Salary')
      await type('Amount per occurrence', '1200')
    },
    submit: 'Save income',
    path: '/v1/budget/7/incomes',
  },
  'money between two categories': {
    form: () => <MonthWithMove />,
    fill: () => press('Cover Rent'),
    submit: /^Move/,
    path: '/v1/budget/7/2026/7/move',
    close: () => pressLast('Cancel'),
  },
}

type Saved = Promise<unknown>
/** The ones that take no second save after a lost answer until the person has gone to look. */
const ONE_TRY: Record<string, Readonly<{ path: string; /** With `read`, as after the person has refreshed the page, which lifts its lock. */ useSave: () => (read?: boolean) => Saved; cache?: (client: QueryClient) => void; /** It stays open after a server error, over this list. */ staysOpenOver?: QueryKey; /** It keeps its key until the goal's activity shows an entry of this type. */ seenAs?: string }>> = {
  'an account': {
    path: '/v1/account/offline',
    useSave: () => { const { mutateAsync } = useCreateOfflineAccount(); return () => mutateAsync({ name: 'Cash', currencyId: 1, currentBalance: 10 }) },
  },
  'a transaction': {
    path: '/v1/account/9/transaction',
    useSave: () => { const { mutateAsync } = useCreateManualTransaction(); return () => mutateAsync({ accountId: 9, payload: { settlementAmount: -12 } } as never) },
  },
  'a category': {
    path: '/v1/category',
    cache: (client) => client.setQueryData(categoriesKey(EPOCH), { categories: [] }),
    useSave: () => { const { mutateAsync } = useCategoryWrite(); return () => mutateAsync({ type: 'create', payload: { name: 'Groceries', color: '#94A3B8', icon: 'coffee' } }) },
  },
  'a portfolio': {
    path: '/v1/portfolio',
    useSave: () => { const { mutateAsync } = useCreatePortfolio(); return () => mutateAsync({ name: 'Shares', currencyId: 1 }) },
  },
  'a goal': {
    path: '/v1/goals',
    useSave: () => { const { mutateAsync } = useCreateGoal(); return () => mutateAsync({ name: 'Trip', targetAmount: 900 } as never) },
  },
  'money for a goal': {
    path: '/v1/goals/2/assign',
    seenAs: 'assigned',
    useSave: () => { const { clearGoalUnknown, mutateAsync } = useGoalMutations(); return (read) => { if (read) clearGoalUnknown(2); return mutateAsync({ kind: 'assign', goalId: 2, amount: 50 }) } },
  },
  'money out of a goal': {
    path: '/v1/goals/2/move-out',
    seenAs: 'moved_out',
    useSave: () => { const { clearGoalUnknown, mutateAsync } = useGoalMutations(); return (read) => { if (read) clearGoalUnknown(2); return mutateAsync({ kind: 'move-out', goalId: 2, amount: 50 }) } },
  },
  "a loan's adjustment": {
    path: '/v1/loan/5/adjustments',
    staysOpenOver: [...loanHistoryKey(EPOCH, 5), 'adjustments'],
    useSave: () => { const { markAuthoritativeRefresh, mutateAsync } = useLoanMetadataMutation(); return (read) => { if (read) markAuthoritativeRefresh(5); return mutateAsync({ loanId: 5, kind: 'adjustment', value: { type: 'BALANCE_CORRECTION', amount: 900, effectiveDate: '2026-06-01' } }) } },
  },
  "a loan's rate": {
    path: '/v1/loan/5/rate-periods',
    staysOpenOver: [...loanHistoryKey(EPOCH, 5), 'rates'],
    useSave: () => { const { markAuthoritativeRefresh, mutateAsync } = useLoanMetadataMutation(); return (read) => { if (read) markAuthoritativeRefresh(5); return mutateAsync({ loanId: 5, kind: 'rate', value: { effectiveDate: '2026-06-01', annualInterestRateBps: 375 } }) } },
  },
  'a budget': {
    path: '/v1/budget',
    useSave: () => { const { mutateAsync } = useCreateBudget(); return () => mutateAsync({ draft: { household: 1, dependents: 0, incomes: [], visibility: 'household' }, payload: { dependentsNum: 0, houseHoldSize: 1, incomes: [] } }) },
  },
}

// The move between two categories is offered in the running month only. Just the date is set.
beforeEach(() => jest.useFakeTimers({ now: new Date('2026-07-10T12:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] }))
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks() })

const KEY = /^[A-Za-z0-9_-]{16,100}$/

describe.each(Object.entries(FORMS))('%s', (_name, { close, fill, form, params = {}, path, submit }) => {
  const save = () => pressLast(submit)

  it('is sent again with the same key after a lost answer, and with another one once opened again', async () => {
    mockParams = params
    const { sent } = serve(path)
    const { queryClient, showing } = await show(form())
    await fill()
    await save()
    await waitFor(() => expect(sent).toHaveLength(1))

    await press('Check now')
    await screen.findByText("We didn't find it")
    await save()
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[0]!.key).toMatch(KEY)
    expect(sent[1]).toEqual(sent[0])

    await press('Check now')
    await screen.findByText("We didn't find it")
    // Typed and not there: closing asks first.
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.find(({ style }) => style === 'destructive')?.onPress?.() })
    if (close) await close()
    else await showing(null)
    await act(async () => { await queryClient.invalidateQueries() })
    if (!close) await showing(form())
    await fill()
    await save()
    await waitFor(() => expect(sent).toHaveLength(3))
    // The same thing entered a second time, and not the first one once more.
    expect(sent[2]).toEqual({ ...sent[0], key: expect.stringMatching(KEY) })
    expect(sent[2]!.key).not.toBe(sent[0]!.key)
  })
})

describe.each(Object.entries(ONE_TRY))('%s', (_name, { cache, path, useSave }) => {
  it('is not sent again after a lost answer, and is a new one when opened again', async () => {
    const { sent } = serve(path)
    const Form = () => {
      const save = useSave()
      return <Button label="Save" onPress={() => { void save().catch(noop) }} />
    }
    const queryClient = newCache()
    cache?.(queryClient)
    const first = await show(<Form />, queryClient)
    const attempt = async () => { await press('Save'); await act(async () => undefined) }
    await attempt()
    expect(sent).toHaveLength(1)
    await attempt()
    const tries = sent.length
    // Most are locked now. The others never repeat the key of a save they can't say anything about.
    expect(new Set(sent.map(({ key }) => key)).size).toBe(tries)

    await first.showing(null)
    const again = newCache()
    cache?.(again)
    await show(<Form />, again)
    await attempt()
    expect(sent).toHaveLength(tries + 1)
    expect(sent.at(-1)!.key).toMatch(KEY)
    expect(sent.map(({ key }) => key).indexOf(sent.at(-1)!.key)).toBe(tries)
    expect(sent.at(-1)!.body).toBe(sent[0]!.body)
  })
})

describe.each(Object.entries(ONE_TRY).flatMap(([name, { staysOpenOver, ...form }]) => (staysOpenOver ? [{ ...form, name, staysOpenOver }] : [])))('$name after a server error', ({ path, staysOpenOver, useSave }) => {
  it('is sent again with the same key until the list was read', async () => {
    const { sent } = serve(path, true)
    const Form = () => {
      const save = useSave()
      useQuery({ queryKey: staysOpenOver, queryFn: async () => [] })
      return <Button label="Save" onPress={() => { void save(true).catch(noop) }} />
    }
    const { queryClient } = await show(<Form />)
    const attempt = async () => { await press('Save'); await act(async () => undefined) }
    await attempt()
    await attempt()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    await act(async () => { await queryClient.invalidateQueries({ queryKey: staysOpenOver }) })
    await attempt()
    expect(sent[2]!.key).not.toBe(sent[0]!.key)
  })
})

describe.each(Object.entries(ONE_TRY).flatMap(([name, { seenAs, ...form }]) => (seenAs ? [{ ...form, name, seenAs }] : [])))('$name after a server error', ({ path, seenAs, useSave }) => {
  it("is sent again with the same key until the goal's activity shows it", async () => {
    const { sent } = serve(path, true)
    let activities: object[] = []
    const Form = () => {
      const save = useSave()
      useQuery({ queryKey: goalActivityKey(EPOCH, 2), queryFn: async () => ({ pages: [{ activities }], pageParams: [0] }) })
      return <Button label="Save" onPress={() => { void save(true).catch(noop) }} />
    }
    const { queryClient } = await show(<Form />)
    const attempt = async () => { await press('Save'); await act(async () => undefined) }
    const read = () => act(async () => { await queryClient.invalidateQueries({ queryKey: goalActivityKey(EPOCH, 2) }) })
    await attempt()
    await read()
    await attempt()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    activities = [{ goalActivityKey: 1, type: seenAs, amount: 50, occurredAt: '2026-07-10T12:00:00.000Z' }]
    await read()
    await attempt()
    expect(sent[2]).toEqual({ ...sent[0], key: expect.stringMatching(KEY) })
    expect(sent[2]!.key).not.toBe(sent[0]!.key)
  })
})

describe('the requests that add something each time', () => {
  const root = join(__dirname, '..')
  const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|test-fixtures/.test(file))
    .map((file) => ({ file, text: readFileSync(join(root, file), 'utf8') }))
  const template = (path: string) => path.split('?')[0]!.replace(/\$\{[^}]*\}|(?<=\/)\d+/g, ':id')
  const posts = (factory: string) => sources.flatMap(({ file, text }) => (
    [...text.matchAll(new RegExp(`(?<![A-Za-z])${factory}\\(\\{[\\s\\S]*?\\n? *\\}\\)`, 'g'))]
      .filter(([call]) => /method: 'POST'/.test(call))
      .map(([call]) => `${file.split('/').at(-1)}: ${/(?:path: |path: )([^\n]*?),?(?: schema:.*)?$/m.exec(call)?.[1]?.replace(/,$/, '') ?? call}`)
  ))

  it('are each tried here', () => {
    const tried = [...Object.values(FORMS), ...Object.values(ONE_TRY)].map(({ path }) => template(path)).sort()
    expect(tried).toEqual([...KEYED].sort())
    expect(posts('keyedWriteEndpoint')).toHaveLength(KEYED.length)
  })

  it('are all there are: every other POST says why it needs no key', () => {
    expect(posts('writeEndpoint').sort()).toEqual(Object.values(WITHOUT_A_KEY).flat().sort())
  })
})

/** The API's keyed routes that the app calls. It never calls manual-assets/import. */
const KEYED = [
  '/v1/account/:id/transaction',
  '/v1/account/offline',
  '/v1/budget',
  '/v1/budget/:id/:id/:id/move',
  '/v1/budget/:id/incomes',
  '/v1/category',
  '/v1/expense-groups',
  '/v1/expense-groups/:id/members',
  '/v1/expense-groups/:id/settlements',
  '/v1/goals',
  '/v1/goals/:id/assign',
  '/v1/goals/:id/fund-transaction',
  '/v1/goals/:id/move-out',
  '/v1/installment-plans',
  '/v1/loan',
  '/v1/loan/:id/adjustments',
  '/v1/loan/:id/rate-periods',
  '/v1/manual-assets',
  '/v1/manual-assets/crypto-wallets',
  '/v1/portfolio',
  '/v1/portfolio/:id/transaction',
  '/v1/rule',
]

/** As in the API's own list (`request-key-routes.http.test.ts`), by where the app declares them. */
const WITHOUT_A_KEY: Record<string, string[]> = {
  'answers, or is sent, a secret, a token or a link that must not be stored': [
    "enable-banking-credential-contract.ts: '/v1/user/enable-banking-credential'",
    "enable-banking-credential-contract.ts: '/v1/user/enable-banking-credential/activate'",
    "enable-banking-credential-contract.ts: '/v1/user/enable-banking-credential/certificate'",
    "enable-banking-credential-contract.ts: '/v1/user/enable-banking-credential/setup-link'",
    "household-contract.ts: '/v1/household/invites'",
    'household-contract.ts: `/v1/household/invites/${householdInviteKey}/resend`',
    "simplefin-connect-contract.ts: '/v1/banking/simplefin/connections'",
    'start-connection-contract.ts: `/v1/banking/bank/${encodeURIComponent(trimmed)}/start?returnTo=mobile`',
    'transaction-attachments-contract.ts: `/v1/account/transaction/${transactionId}/attachments/upload-url`',
    'transaction-import-contract.ts: `/v1/account/${accountId}/transaction/upload`',
  ],
  'only reads, asks or sends something; the household keeps nothing more': [
    "portfolio-import-contract.ts: importSessionPath(importSessionId, '/column-mapping/suggest')",
    "push-contract.ts: '/v1/user/me/push-test'",
    "rules-contract.ts: '/v1/rule/preview'",
    'transaction-import-contract.ts: `/v1/account/${accountId}/transaction/import/preview`',
    "transaction-ocr-contract.ts: '/v1/account/transaction/ocr'",
  ],
  'sets a state, so the same request again changes nothing more': [
    "assistant-contract.ts: '/v1/assistant/consent'",
    'existing-account-offers-contract.ts: `/v1/banking/existing-account-offers/${offerId}`',
    "first-answer-contract.ts: path + '/actions'",
    'goals-contract.ts: `/v1/goals/${goalId}/restore`',
    "household-contract.ts: '/v1/household/transfer-ownership'",
    "onboarding-contract.ts: '/v1/user/me/onboarding/complete'",
    "push-contract.ts: '/v1/user/me/push-devices'",
    'reconnect-card-questions-contract.ts: `/v1/banking/reconnect-card-questions/${questionId}`',
    'recurring-contract.ts: `/v1/recurring/${id}/confirm`',
    'recurring-contract.ts: `/v1/recurring/${id}/dismiss`',
    "rules-contract.ts: '/v1/rule/suggestions/dismiss'",
    'transaction-import-contract.ts: `${sessionPath(id)}/cancel`',
    "weekly-review-contract.ts: path + '/' + encodeURIComponent(ref) + '/actions'",
  ],
  'starts a job or an import that can run again without adding anything twice': [
    'account-recalculation-contract.ts: `/v1/account/${accountId}/recalculate`',
    'crypto-wallet-contract.ts: `/v1/manual-assets/${assetId}/sync`',
    "data-export-contract.ts: '/v1/user/me/exports'",
    "portfolio-import-contract.ts: importSessionPath(importSessionId, '/confirm')",
    "portfolio-import-contract.ts: importSessionPath(importSessionId, '/parse')",
    'portfolio-import-contract.ts: `/v1/portfolio/${portfolioId}/import-sessions`',
    "recurring-contract.ts: '/v1/recurring/detect'",
    'rules-contract.ts: applyPath(target)',
    'rules-contract.ts: applyPath(target)',
    'transaction-import-contract.ts: SESSIONS_PATH',
    'transaction-import-contract.ts: `${SESSIONS_PATH}/pdf`',
    'transaction-import-contract.ts: `${sessionPath(id)}/parse`',
  ],
  'the same request again is refused, or replaces what the first one made': [
    'budgets-contract.ts: `/v1/budget/${budgetId}/category`',
    'crypto-wallet-contract.ts: `/v1/manual-assets/${assetId}/addresses`',
    'expense-groups-contract.ts: `${base(groupId)}/shares`',
    'goals-contract.ts: `/v1/goals/${goalId}/accounts`',
    'household-contract.ts: `/v1/household/invites/${encodeURIComponent(trimmed)}/accept?guide=1`',
    'installments-contract.ts: installmentLinkPath(planId, installmentNumber)',
    'loans-contract.ts: `/v1/loan/${loanId}/repayments/link?transactionKey=${transactionKey}`',
    'manual-assets-contract.ts: `/v1/manual-assets/${assetId}/valuations`',
    'proposals-contract.ts: `/v1/assistant/proposals/${proposalId}/${decision}`',
    'reimbursements-contract.ts: `/v1/account/transaction/${pathId(transactionId)}/reimbursements`',
    'rule-presets-contract.ts: `/v1/rule/presets/${encodeURIComponent(code)}/install`',
    "tags-contract.ts: '/v1/tag'",
    'transaction-attachments-contract.ts: `/v1/account/transaction/${transactionId}/attachments`',
    'transaction-import-contract.ts: `${sessionPath(id)}/commit`',
    "transaction-match-contract.ts: `/v1/account/transaction/${pathId(transactionId)}/${answer === 'match' ? 'match' : 'match/dismiss'}`",
  ],
}
