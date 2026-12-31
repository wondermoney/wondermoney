import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { markIntroCompleted } from '@/lib/auth/first-run-intro'
import { requestSignUpAfterSignOut, takeSignUpAfterSignOut } from '@/lib/auth/sign-up-after-sign-out'
import { initMobileI18n } from '@/lib/i18n'

import WelcomeRoute from './welcome'

const mockPush = jest.fn()
const mockSetItem = jest.fn()
const mockDeleteItem = jest.fn()
jest.mock('expo-secure-store', () => ({
  setItemAsync: (...args: unknown[]) => mockSetItem(...args),
  deleteItemAsync: (...args: unknown[]) => mockDeleteItem(...args),
}))
const mockIntro = { demo: false, passwordSignIn: true }

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: () => undefined,
}))

jest.mock('@/lib/auth/first-run-intro', () => ({
  markIntroCompleted: jest.fn(),
}))

jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: (select: (features: { demo?: boolean }) => boolean | undefined) => select({ demo: mockIntro.demo }) === true,
  useOidcProvider: () => null,
  usePasswordSignIn: () => mockIntro.passwordSignIn,
}))

jest.mock('@/features/auth/social-sign-in', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text } = require('react-native')
  return { SocialSignIn: ({ onBeforeSignIn }: { onBeforeSignIn: () => void }) => <Text onPress={onBeforeSignIn}>social-sign-in-block</Text> }
})

jest.mock('@/components/providers/product-runtime-provider', () => ({
  useProductRuntime: () => ({ signInWithSso: jest.fn(), blockAccess: jest.fn() }),
}))

jest.mock('@/features/auth/use-demo-sign-in', () => ({
  useDemoSignIn: () => ({ signIn: jest.fn(), status: 'idle' }),
}))

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><WelcomeRoute /></I18nextProvider>)
}

async function goToSave(view: Awaited<ReturnType<typeof renderRoute>>) {
  await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
  await fireEvent.press(view.getByRole('button', { name: 'Decide later' }))
}

describe('WelcomeRoute', () => {
  beforeEach(() => {
    mockPush.mockReset()
    mockSetItem.mockReset()
    mockDeleteItem.mockReset()
    jest.mocked(markIntroCompleted).mockClear()
    Object.assign(mockIntro, { demo: false, passwordSignIn: true })
    takeSignUpAfterSignOut()
  })

  it('shows the intro to someone new', async () => {
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Get started' })).toBeOnTheScreen()
  })

  it('hands only the final choice to the native provider flow', async () => {
    const view = await renderRoute()
    for (const name of ['Get started', 'Build a budget', 'Back', 'Track my investments']) {
      await fireEvent.press(view.getByRole('button', { name }))
    }
    expect(mockSetItem).not.toHaveBeenCalled()
    await fireEvent.press(view.getByText('social-sign-in-block'))
    expect(mockSetItem).toHaveBeenCalledWith('wondermoney.onboarding.goals', JSON.stringify(['investments_net_worth']))
    expect(markIntroCompleted).toHaveBeenCalled()
  })

  it('opens sign-in from "I already have an account"', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'I already have an account' }))
    expect(mockPush).toHaveBeenCalledWith('/sign-in')
  })

  it('asks for the account with Apple, Google or email, and email opens sign-up without them', async () => {
    const view = await renderRoute()
    await goToSave(view)

    expect(view.getByText('social-sign-in-block')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Continue with email' }))
    expect(mockPush).toHaveBeenCalledWith('/sign-up?via=intro')
    expect(mockDeleteItem).toHaveBeenCalledWith('wondermoney.onboarding.goals')
    expect(markIntroCompleted).toHaveBeenCalled()
  })

  it('offers no email sign-up on a server that takes no passwords', async () => {
    mockIntro.passwordSignIn = false
    const view = await renderRoute()
    await goToSave(view)
    expect(view.queryByRole('button', { name: 'Continue with email' })).toBeNull()
  })

  it('offers sample data only when the server has the demo', async () => {
    const without = await renderRoute()
    await goToSave(without)
    expect(without.queryByRole('link', { name: 'Explore with sample data' })).toBeNull()
    await without.unmount()

    mockIntro.demo = true
    const view = await renderRoute()
    await goToSave(view)
    expect(view.getByRole('link', { name: 'Explore with sample data' })).toBeOnTheScreen()
  })

  it('carries on to sign-up when signing out of the demo was to create an account', async () => {
    requestSignUpAfterSignOut()
    await renderRoute()
    expect(mockPush).toHaveBeenCalledWith('/sign-up?from_demo=1')
    expect(takeSignUpAfterSignOut()).toBe(false)
  })
})
