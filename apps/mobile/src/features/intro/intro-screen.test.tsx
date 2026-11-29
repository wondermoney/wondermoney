import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { BackHandler, Text } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { IntroScreen, type IntroScreenProps } from './intro-screen'

async function renderIntro(props: Partial<IntroScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const handlers = {
    onSignIn: jest.fn(),
    onReachSave: jest.fn(),
    onToggleGoal: jest.fn(),
  }
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <IntroScreen
        goals={[]}
        saveActions={<Text>sign-up-buttons</Text>}
        {...handlers}
        {...props}
      />
    </I18nextProvider>,
  )
  return { view, ...handlers }
}

describe('IntroScreen', () => {
  it('opens on the app, with two things to press and an example marked as one', async () => {
    const { view, onSignIn } = await renderIntro()

    expect(view.getByRole('header', { name: 'All your money in one calm place.' })).toBeOnTheScreen()
    expect(view.getByText('Example')).toBeOnTheScreen()
    expect(view.getAllByRole('button')).toHaveLength(2)
    expect(view.queryByLabelText('Email')).toBeNull()
    expect(view.queryByText('sign-up-buttons')).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'I already have an account' }))
    expect(onSignIn).toHaveBeenCalled()
  })

  it('walks what it does, privacy and goals, then asks for the account', async () => {
    const { view, onReachSave } = await renderIntro({ goals: ['budget'] })

    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    expect(view.getByRole('header', { name: 'See where your money goes.' })).toBeOnTheScreen()
    expect(view.getByRole('progressbar', { name: 'Step 1 of 3' })).toBeOnTheScreen()

    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(view.getByRole('header', { name: 'Read-only means read-only.' })).toBeOnTheScreen()
    expect(view.getByText('Open source. Read the code, or run it on your own server.')).toBeOnTheScreen()

    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(view.getByRole('header', { name: 'What do you want to improve first?' })).toBeOnTheScreen()
    expect(view.getByRole('checkbox', { name: 'Build a better budget' })).toBeChecked()
    expect(onReachSave).not.toHaveBeenCalled()

    await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
    expect(view.getByRole('header', { name: 'Save your setup' })).toBeOnTheScreen()
    expect(view.getByText('sign-up-buttons')).toBeOnTheScreen()
    // The goals chosen a step ago, as what the account keeps.
    expect(view.getByText('Build a better budget')).toBeOnTheScreen()
    expect(view.getByRole('link', { name: 'Terms' })).toBeOnTheScreen()
    expect(onReachSave).toHaveBeenCalledTimes(1)
  })

  it('skips the tour straight to the account, and goes back a step at a time', async () => {
    const { view } = await renderIntro()

    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    await fireEvent.press(view.getByRole('button', { name: 'Skip' }))
    expect(view.getByRole('header', { name: 'Save your setup' })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Skip' })).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(view.getByRole('header', { name: 'What do you want to improve first?' })).toBeOnTheScreen()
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
          <IntroScreen focused={focused} goals={[]} onSignIn={jest.fn()} onToggleGoal={jest.fn()} saveActions={null} />
        </I18nextProvider>
      )
      const view = await render(tree(true))
      await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
      await fireEvent.press(view.getByRole('button', { name: 'Continue' }))
      expect(listeners).toHaveLength(1)
      await act(async () => { expect(listeners[0]()).toBe(true) })
      expect(view.getByRole('header', { name: 'See where your money goes.' })).toBeOnTheScreen()

      // Sign-up pushed over the intro: the press is the router's.
      await view.rerender(tree(false))
      expect(listeners).toHaveLength(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('passes goal choices up', async () => {
    const { view, onToggleGoal } = await renderIntro()
    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    await fireEvent.press(view.getByRole('button', { name: 'Skip' }))
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))

    await fireEvent.press(view.getByRole('checkbox', { name: 'Track investments and net worth' }))
    expect(onToggleGoal).toHaveBeenCalledWith('investments_net_worth')
  })

  it('shows the demo line only when the route passes one', async () => {
    const { view } = await renderIntro({ demoAction: <Text>demo-line</Text> })
    await fireEvent.press(view.getByRole('button', { name: 'Get started' }))
    await fireEvent.press(view.getByRole('button', { name: 'Skip' }))
    expect(view.getByText('demo-line')).toBeOnTheScreen()
  })
})
