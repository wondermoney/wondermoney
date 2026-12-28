import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type Href, router, Stack } from 'expo-router'
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, AppState, type AppStateStatus, BackHandler, Dimensions, Text } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import type { ReadEndpoint } from '@/lib/api/runtime-schema'
import { initMobileI18n } from '@/lib/i18n'
import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'
import { themeTokens } from '@/theme/tokens'

import { ExampleDataOption } from './example-data-option'
import { ExampleRoute } from './example-route'
import { endExampleVisit } from './example-visit'
import { exampleAnswers } from './test-fixtures'

jest.mock('victory-native', () => ({ CartesianChart: () => null, Area: () => null, Line: () => null }))
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined) }))
jest.mock('@/lib/server/use-instance', () => ({ useConfirmedFeature: () => true }))
jest.mock('@/lib/telemetry/analytics', () => ({
  ...jest.requireActual<typeof import('@/lib/telemetry/analytics')>('@/lib/telemetry/analytics'),
  captureAnalyticsEvent: jest.fn(),
}))

type Runtime = { epochId: number; apiClient: { read: jest.Mock; write: jest.Mock } }
let mockSession: { runtime: Runtime | null; blockAccess: jest.Mock }
const mockSessionReaders = new Set<() => void>()
jest.mock('@/components/providers/product-runtime-provider', () => {
  const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react')
  const subscribe = (reader: () => void) => { mockSessionReaders.add(reader); return () => { mockSessionReaders.delete(reader) } }
  return { useProductRuntime: () => useSyncExternalStore(subscribe, () => mockSession) }
})
const signedInAs = (next: Runtime | null) => act(async () => {
  mockSession = { ...mockSession, runtime: next }
  mockSessionReaders.forEach((reader) => reader())
})

let answers: Record<string, unknown>
let accounts: unknown[]
let appCache: QueryClient
let changeAppState: (state: AppStateStatus) => void

const read = jest.fn(async (endpoint: ReadEndpoint<unknown>) => {
  const path = endpoint.path.split('?')[0]!
  if (path.startsWith('/v1/example/')) {
    const answer = answers[path]
    if (answer instanceof Error) throw answer
    if (answer === undefined) throw new Error(`nothing answers ${path}`)
    return endpoint.schema.parse(answer)
  }
  if (path === '/v1/account') return { accounts }
  throw new Error(`the person's own ${path} was read`)
})
const write = jest.fn()
const runtime = (epochId: number): Runtime => ({ epochId, apiClient: { read: read as jest.Mock, write } })

beforeEach(() => {
  jest.clearAllMocks()
  answers = { ...exampleAnswers }
  accounts = []
  appCache = new QueryClient()
  mockSession = { runtime: runtime(7), blockAccess: jest.fn() }
  const listeners = new Set<(state: AppStateStatus) => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: never) => {
    listeners.add(listener)
    return { remove: () => listeners.delete(listener) }
  }) as never)
  changeAppState = (state) => listeners.forEach((listener) => listener(state))
})
afterEach(() => endExampleVisit())

const settle = () => act(async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); await jest.advanceTimersByTimeAsync(600) })

async function openApp(initialUrl = '/') {
  const i18n = await initMobileI18n('en')
  function Layout() {
    return <QueryClientProvider client={appCache}><I18nextProvider i18n={i18n}><Stack screenOptions={{ headerShown: false }} /></I18nextProvider></QueryClientProvider>
  }
  const app = await renderRouter({
    _layout: Layout,
    index: () => <><Text>own home</Text><ExampleDataOption source="home" /></>,
    onboarding: () => <><Text>account step</Text><ExampleDataOption source="first_run" /></>,
    goals: () => <Text>own goals</Text>,
    example: ExampleRoute,
  }, { initialUrl })
  await settle()
  return app
}

async function lookAround(initialUrl = '/') {
  const app = await openApp(initialUrl)
  await fireEvent.press(screen.getByRole('button', { name: 'Look around with example data' }))
  await settle()
  return app
}

const expectOwnHome = (app: Awaited<ReturnType<typeof openApp>>) => {
  expect(app.getPathname()).toBe('/')
  expect(screen.getByText('own home')).toBeOnTheScreen()
  expect(screen.queryByTestId('example-frame')).toBeNull()
}

const SCREENS = [
  ['home', 'Home', 'Net worth'],
  ['transactions', 'Transactions', 'Last 30 days'],
  ['budgets', 'Budgets', 'Household budget'],
  ['portfolio', 'Portfolio', 'Example Industries'],
] as const

describe('every example screen', () => {
  it.each(SCREENS)('%s stands in the frame, under the bar and beside the made-up household', async (tab, name, content) => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    await lookAround()
    await fireEvent.press(screen.getByTestId(`example-tab-${tab}`))
    await settle()

    expect(screen.getAllByText(content).length).toBeGreaterThan(0)
    expect(screen.getByTestId('example-frame')).toHaveStyle({ backgroundColor: themeTokens.colors.light.example })
    const bar = within(screen.getByTestId('example-bar'))
    expect(bar.getByText('Example data. None of this is yours.')).toBeOnTheScreen()
    expect(bar.getByLabelText(`Example data. None of this is yours. ${name}`)).toHaveProp('accessibilityLiveRegion', 'polite')
    expect(announce).toHaveBeenLastCalledWith(`Example data. None of this is yours. ${name}`)
    // One button in the bar, and it is the way out: nothing closes the bar.
    expect(bar.getAllByRole('button')).toHaveLength(1)
    expect(bar.getByRole('button', { name: 'Add my own data' })).toBeOnTheScreen()
    const household = within(screen.getByTestId('example-household'))
    expect(household.getByText('Sofia Martins household')).toBeOnTheScreen()
    expect(household.getByText('Made-up household')).toBeOnTheScreen()
  })

  it.each(SCREENS)('%s writes nothing, leads nowhere of the person’s and asks only the example', async (tab) => {
    const app = await lookAround()
    await fireEvent.press(screen.getByTestId(`example-tab-${tab}`))
    await settle()

    // Everything pressable in the example but the way out.
    for (let index = 0; index < screen.queryAllByRole('button').length; index += 1) {
      const button = screen.queryAllByRole('button')[index]!
      if (button.props.testID === 'example-own-data') continue
      await fireEvent.press(button)
      await settle()
      expect(app.getPathname()).toBe('/example')
    }
    expect(screen.queryAllByRole('link')).toHaveLength(0)
    expect(write).not.toHaveBeenCalled()
    // `read` throws for any path of the person's but the one the option is decided by.
    const own = read.mock.calls.map(([endpoint]) => endpoint.path).filter((path) => !path.startsWith('/v1/example/'))
    expect(new Set(own)).toEqual(new Set(['/v1/account']))
  })

  it.each([[1, 'row'], [2.3, 'column']] as const)('at text size %d the bar is a %s, so it never crowds out the screen', async (fontScale, flexDirection) => {
    const window = Dimensions.get('window')
    await act(async () => { Dimensions.set({ window: { ...window, fontScale } } as never) })
    await lookAround()
    expect(screen.getByTestId('example-bar')).toHaveStyle({ flexDirection })
    await act(async () => { Dimensions.set({ window } as never) })
  })

  it('says the example has no budget yet, under the usual headings, when the month has none', async () => {
    answers['/v1/example/budget/full'] = { budgets: [] }
    await lookAround()
    expect(screen.getByRole('header', { name: 'This month' })).toBeOnTheScreen()
    expect(screen.getByText('No budget yet')).toBeOnTheScreen()
    await fireEvent.press(screen.getByTestId('example-tab-budgets'))
    await settle()
    expect(screen.getByRole('header', { name: 'Budgets' })).toBeOnTheScreen()
    expect(screen.getByText('No budget yet')).toBeOnTheScreen()
    // Nothing offers to create one.
    expect(screen.getAllByRole('button').map((button) => button.props.testID)).toEqual(['example-own-data'])
  })

  it('offers a second try, still inside the frame, when a part does not load', async () => {
    answers['/v1/example/budget/full'] = new ApiError('network')
    await lookAround()
    await fireEvent.press(screen.getByTestId('example-tab-budgets'))
    await settle()
    answers['/v1/example/budget/full'] = exampleAnswers['/v1/example/budget/full']
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
    await settle()
    expect(screen.getByRole('header', { name: 'Household budget' })).toBeOnTheScreen()
    expect(screen.getByTestId('example-frame')).toBeOnTheScreen()
  })
})

describe('leaving the example', () => {
  it.each([['/', 'own home'], ['/onboarding', 'account step']])('goes back to %s with "Add my own data"', async (from, text) => {
    const app = await lookAround(from)
    expect(app.getPathname()).toBe('/example')
    await fireEvent.press(screen.getByRole('button', { name: 'Add my own data' }))
    await settle()
    expect(app.getPathname()).toBe(from)
    expect(screen.getByText(text)).toBeOnTheScreen()
    expect(screen.queryByTestId('example-frame')).toBeNull()
  })

  it('goes back to the example’s Home first with Android’s back', async () => {
    const add = jest.spyOn(BackHandler, 'addEventListener')
    await lookAround()
    add.mockClear()
    await fireEvent.press(screen.getByTestId('example-tab-budgets'))
    await settle()
    const goBack = add.mock.calls.find(([event]) => event === 'hardwareBackPress')![1]
    await act(async () => { expect(goBack({} as never)).toBe(true) })
    expect(screen.getByTestId('example-tab-home')).toHaveProp('accessibilityState', { selected: true })
    expect(screen.getByTestId('example-frame')).toBeOnTheScreen()
  })

  it('shows the person’s own Home when the app comes back from the background', async () => {
    const app = await lookAround()
    // The app switcher or a system sheet alone does not end it.
    await act(async () => changeAppState('inactive'))
    expect(screen.getByTestId('example-frame')).toBeOnTheScreen()
    await act(async () => changeAppState('background'))
    await settle()
    await act(async () => changeAppState('active'))
    expectOwnHome(app)
  })

  it('ends when a link or a tapped notification opens something, and going back is the person’s own', async () => {
    const app = await lookAround()
    await act(async () => router.push('/goals' as Href))
    await settle()
    expect(screen.getByText('own goals')).toBeOnTheScreen()
    expect(screen.queryByTestId('example-frame', { includeHiddenElements: true })).toBeNull()
    await act(async () => router.back())
    await settle()
    expectOwnHome(app)
  })

  it('never opens by its address', async () => {
    expectOwnHome(await openApp('/example'))
    expect(read.mock.calls.some(([endpoint]) => endpoint.path.startsWith('/v1/example/'))).toBe(false)
    expect(captureAnalyticsEvent).not.toHaveBeenCalled()
  })

  it.each([401, 403, 404])('ends when the server answers %d', async (status) => {
    const app = await lookAround()
    answers['/v1/example/portfolio/holdings'] = new ApiError('http', status)
    await fireEvent.press(screen.getByTestId('example-tab-portfolio'))
    await settle()
    expectOwnHome(app)
  })

  it('stops being offered when the server closed it for an account added elsewhere', async () => {
    const app = await lookAround()
    accounts = [{ accountKey: 1 }]
    answers['/v1/example/portfolio/dashboard'] = new ApiError('http', 404)
    await fireEvent.press(screen.getByTestId('example-tab-portfolio'))
    await settle()
    expectOwnHome(app)
    expect(screen.queryByTestId('example-data-option')).toBeNull()
  })

  it('ends once the household has an account', async () => {
    const app = await lookAround()
    accounts = [{ accountKey: 1 }]
    await act(async () => { await appCache.invalidateQueries() })
    await settle()
    expectOwnHome(app)
    expect(screen.queryByTestId('example-data-option')).toBeNull()
  })

  it('is dropped on sign-out, and the next person starts on their own Home', async () => {
    const app = await lookAround()
    await signedInAs(null)
    expect(screen.queryByTestId('example-frame')).toBeNull()
    await signedInAs(runtime(8))
    await settle()
    expectOwnHome(app)
  })

  it('asks for the second step when the server wants it, instead of closing quietly', async () => {
    answers['/v1/example/net-worth'] = new ApiError('mfa-required', 403)
    await lookAround()
    expect(mockSession.blockAccess).toHaveBeenCalledWith('mfa-required')
  })
})

describe('what the example leaves behind', () => {
  it('is nothing: the app’s own cache never holds it, and each visit reads it again', async () => {
    await lookAround()
    const exampleReads = () => read.mock.calls.filter(([endpoint]) => endpoint.path === '/v1/example/').length
    expect(exampleReads()).toBe(1)
    const cached = () => JSON.stringify(appCache.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]))
    expect(cached()).not.toContain('Sofia Martins')
    expect(cached()).not.toContain('example')

    await fireEvent.press(screen.getByRole('button', { name: 'Add my own data' }))
    await settle()
    expect(cached()).not.toContain('Sofia Martins')
    await fireEvent.press(screen.getByRole('button', { name: 'Look around with example data' }))
    await settle()
    expect(exampleReads()).toBe(2)
  })

  it('is one event per visit, whatever is looked at', async () => {
    await lookAround('/onboarding')
    for (const [tab] of SCREENS) { await fireEvent.press(screen.getByTestId(`example-tab-${tab}`)); await settle() }
    expect(jest.mocked(captureAnalyticsEvent).mock.calls).toEqual([['example_data_opened', { source: 'first_run' }]])
  })
})
