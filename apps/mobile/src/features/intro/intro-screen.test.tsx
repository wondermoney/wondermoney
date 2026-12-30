import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { BackHandler, Text } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { IntroScreen, type IntroScreenProps } from './intro-screen'

async function renderIntro(props: Partial<IntroScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const handlers = {
    onSignIn: jest.fn(),
    saveActions: jest.fn(() => <Text>sign-up-buttons</Text>),
  }
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <IntroScreen
        {...handlers}
        {...props}
      />
    </I18nextProvider>,
  )
  return { view, ...handlers }
}

describe('IntroScreen', () => {
  it('identifies example data and gives members direct access to sign-in', async () => {
    const { view, onSignIn } = await renderIntro()
    expect(view.getByRole('header', { name: 'Your money in one place' })).toBeOnTheScreen()
    expect(view.getByRole('progressbar', { name: 'Step 1 of 4' })).toBeOnTheScreen()
    expect(view.getByText('Example')).toBeOnTheScreen()
    expect(view.getByText('Net worth')).toBeOnTheScreen()
    expect(view.queryByText('sign-up-buttons')).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'I already have an account' }))
    expect(onSignIn).toHaveBeenCalled()
  })

  it.each([
    ['See everything in one place', 'all_in_one', 'connect your bank'],
    ['Understand my spending', 'spending', 'start tracking your spending'],
    ['Build a budget', 'budget', 'create a budget'],
    ['Manage a credit card', 'credit_card', 'add a credit card'],
    ['Track my investments', 'investments_net_worth', 'create a portfolio'],
    ['Save for a goal', 'financial_freedom', 'set a savings target'],
  ])('moves from %s to personalized registration in one tap', async (label, goal, next) => {
    const { view, saveActions } = await renderIntro()
    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    expect(view.getByRole('header', { name: 'What’s your main goal?' })).toBeOnTheScreen()
    expect(view.getByRole('progressbar', { name: 'Step 2 of 4' })).toBeOnTheScreen()
    expect(saveActions).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: label }))
    expect(view.getByRole('header', { name: 'Create your account' })).toBeOnTheScreen()
    expect(view.getByRole('progressbar', { name: 'Step 3 of 4' })).toBeOnTheScreen()
    expect(view.getByText(`Save your goal and ${next}.`)).toBeOnTheScreen()
    expect(view.getByText(label)).toBeOnTheScreen()
    expect(view.getByText('sign-up-buttons')).toBeOnTheScreen()
    expect(view.getByRole('link', { name: 'Terms' })).toBeOnTheScreen()
    expect(saveActions).toHaveBeenCalledWith(goal)
  })

  it('replaces the choice on Back, including deciding later', async () => {
    const { view, saveActions, onSignIn } = await renderIntro()
    const press = (name: string) => fireEvent.press(view.getByRole('button', { name }))
    await press('Get started')
    await press('Build a budget')
    await press('Back')
    await press('Track my investments')
    expect(saveActions).toHaveBeenLastCalledWith('investments_net_worth')
    expect(view.queryByText('Build a budget')).toBeNull()
    await press('Back')
    await press('Decide later')
    expect(saveActions).toHaveBeenLastCalledWith(null)
    expect(view.queryByText('Your goal')).toBeNull()
    expect(view.getByText('Explore WonderMoney and choose a goal later.')).toBeOnTheScreen()
    await press('Already a member? Sign in')
    expect(onSignIn).toHaveBeenCalled()
  })

  it('explains bank access on demand and returns to the same step and selection', async () => {
    const { view } = await renderIntro()
    const press = (name: string) => fireEvent.press(view.getByRole('button', { name }))
    await press('WonderMoney can’t move your money')
    expect(view.getByRole('header', { name: 'How we protect your data' })).toBeOnTheScreen()
    expect(view.getByText(/Open Banking under PSD2/)).toBeOnTheScreen()
    expect(view.getByText(/private Enable Banking connection key/)).toBeOnTheScreen()
    expect(view.getByText(/Data already imported/)).toBeOnTheScreen()
    await press('Got it')
    await press('Get started')
    await press('Build a budget')
    await press('How we protect your data')
    // The step stays where it is, under the sheet.
    expect(view.getByText('sign-up-buttons')).toBeOnTheScreen()
    await press('Got it')
    expect(view.queryByText(/Open Banking under PSD2/)).not.toBeOnTheScreen()
    expect(view.getByText('Build a budget')).toBeOnTheScreen()
    expect(view.getByText('sign-up-buttons')).toBeOnTheScreen()
  })

  it('walks back with Android\'s back button only while it is the screen showing', async () => {
    const listeners: (() => boolean)[] = []
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.push(listener as () => boolean)
      return { remove: () => { listeners.splice(listeners.indexOf(listener as () => boolean), 1) } }
    })
    try {
      const i18n = await initMobileI18n('en')
      const tree = (focused: boolean) => (
        <I18nextProvider i18n={i18n}>
          <IntroScreen focused={focused} onSignIn={jest.fn()} saveActions={() => null} />
        </I18nextProvider>
      )
      const view = await render(tree(true))
      await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
      await fireEvent.press(view.getByRole('button', { name: 'Decide later' }))
      expect(listeners).toHaveLength(1)
      await act(async () => { expect(listeners[0]()).toBe(true) })
      expect(view.getByRole('header', { name: 'What’s your main goal?' })).toBeOnTheScreen()

      // Sign-up pushed over the intro: the press is the router's.
      await view.rerender(tree(false))
      expect(listeners).toHaveLength(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('shows the demo line only when the route passes one', async () => {
    const { view } = await renderIntro({ demoAction: <Text>demo-line</Text> })
    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    await fireEvent.press(view.getByRole('button', { name: 'Decide later' }))
    expect(view.getByText('demo-line')).toBeOnTheScreen()
  })
})
