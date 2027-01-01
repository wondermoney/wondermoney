import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AppState, Platform } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { ConnectBankScreen, type ConnectBankScreenProps } from './connect-bank-screen'

const mockCapture = jest.fn()
jest.mock('@/lib/telemetry/analytics', () => ({ captureAnalyticsEvent: (...args: unknown[]) => mockCapture(...args) }))

const rows = [
  { id: '1', name: 'Revolut', logo: 'https://logo/revolut.png' },
  { id: '2', name: 'N26', logo: 'https://logo/n26.png' },
]

async function setup(overrides: Partial<ConnectBankScreenProps> = {}) {
  const i18n = await initMobileI18n('en')
  const props: ConnectBankScreenProps = {
    state: { status: 'loaded', rows },
    pendingBankId: null,
    startFailure: null,
    onBack: jest.fn(),
    onRetry: jest.fn(),
    onSelectBank: jest.fn(),
    ...overrides,
  }
  const view = await render(<I18nextProvider i18n={i18n}><ConnectBankScreen {...props} /></I18nextProvider>)
  const update = (next: Partial<ConnectBankScreenProps>) =>
    view.rerender(<I18nextProvider i18n={i18n}><ConnectBankScreen {...props} {...next} /></I18nextProvider>)
  return { view, props, update }
}

describe('ConnectBankScreen', () => {
  it('leaves a drag on a long text to the page on Android', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android')
    try {
      const { view } = await setup()
      const input = view.getByLabelText('Search banks')
      await fireEvent(input, 'scroll', { nativeEvent: { contentOffset: { x: 134, y: 0 } } })
      expect(input.parent?.props.pointerEvents).toBe('box-only')
    } finally {
      os.restore()
    }
  })

  it.each(['list', 'start'])('counts each visible inactive %s notice once and never invents a recovery click', async source => {
    const initial = AppState.currentState
    mockCapture.mockClear()
    try {
      AppState.currentState = 'background'
      const inactive: Partial<ConnectBankScreenProps> = source === 'list'
        ? { state: { status: 'application-inactive' } } : { startFailure: 'application-inactive' }
      const { view, update } = await setup({ measureInactive: true, guidance: 'first-bank', onOpenEnableBanking: jest.fn() })
      await update(inactive)
      const layout = async () => {
        const card = view.getByRole('alert').parent
        let scroll = card?.parent
        while (scroll && !scroll.props.onScroll) scroll = scroll.parent
        if (!card || !scroll) throw new Error('Missing notice or bank scroll view')
        await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } })
        await fireEvent(card, 'layout', { nativeEvent: { layout: { y: 620, height: 100 } } })
        const scrollView = scroll
        return (y: number) => fireEvent(scrollView, 'scroll', { nativeEvent: { contentOffset: { y } } })
      }
      const scroll = await layout()
      await scroll(400)
      expect(mockCapture).not.toHaveBeenCalled()
      await update({ ...inactive, measureInactive: false })
      AppState.currentState = 'active'
      await scroll(0)
      await update(inactive)
      expect(mockCapture).not.toHaveBeenCalled()
      await scroll(400)
      await scroll(0)
      await scroll(400)
      if (source === 'start') await fireEvent.press(view.getByRole('button', { name: 'Open Enable Banking' }))
      const shown = ['in_app_nudge_interacted', { nudge: 'bank_app_inactive_notice', action: 'shown' }]
      expect(mockCapture.mock.calls).toEqual([shown])
      await update({})
      await update({ startFailure: 'general' })
      await update({})
      await update(inactive)
      expect(mockCapture.mock.calls).toEqual([shown])
      await layout()
      expect(mockCapture.mock.calls).toEqual([shown, shown])
    } finally {
      AppState.currentState = initial
    }
  })

  it('shows a loading state', async () => {
    const { view } = await setup({ state: { status: 'loading' } })
    expect(view.getByRole('progressbar')).toBeOnTheScreen()
  })

  it('shows an error state with a working retry action', async () => {
    const { view, props } = await setup({ state: { status: 'error' } })
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(props.onRetry).toHaveBeenCalledTimes(1)
  })

  it('says the Enable Banking application is not active instead of offering a retry that cannot help', async () => {
    const { view } = await setup({ state: { status: 'application-inactive' } })
    expect(view.getByRole('alert')).toHaveTextContent("Your Enable Banking application isn't active")
    expect(view.queryByRole('button', { name: 'Retry' })).not.toBeOnTheScreen()
  })

  it('says Enable Banking refused the key, with the way to the settings, on the list and on a start', async () => {
    const { view, update } = await setup({ state: { status: 'key-refused' } })
    expect(view.getByRole('alert')).toHaveTextContent('Enable Banking refused your key')
    expect(view.getByText(/add a new key on the web in Settings → Bank Provider/)).toBeOnTheScreen()
    await update({ state: { status: 'loaded', rows: [] }, startFailure: 'key-refused' })
    expect(view.getByRole('alert')).toHaveTextContent(/Enable Banking refused your key.*Settings → Bank Provider/)
  })

  it('says the key is active when the setup just finished, above the bank list', async () => {
    const { view } = await setup({ keyActivated: true })
    expect(view.getByText('Step 5 of 5')).toBeOnTheScreen()
    expect(view.getByText('Choose your bank')).toBeOnTheScreen()
    expect(view.getByText('Your Enable Banking key is active.')).toBeOnTheScreen()
    expect(view.getByText('Revolut')).toBeOnTheScreen()
  })

  it('asks for the bank linked at activation on the first link, with a way to Enable Banking for another bank', async () => {
    const { view } = await setup({ guidance: 'first-bank', onOpenEnableBanking: jest.fn() })
    expect(view.getByText('Choose the bank you linked in Enable Banking')).toBeOnTheScreen()
    expect(view.getByText(/For another bank, link it there first with “Link accounts”/)).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Open Enable Banking' })).toBeOnTheScreen()
    expect(view.getByText('Revolut')).toBeOnTheScreen()
  })

  it('asks to link a later bank in Enable Banking first, with a button that opens it', async () => {
    const onOpenEnableBanking = jest.fn()
    const { view } = await setup({ guidance: 'more-banks', onOpenEnableBanking })
    expect(view.getByText('First, link the bank in Enable Banking')).toBeOnTheScreen()
    expect(view.getByText(/select “Link accounts”\. Already linked\? Pick your bank/)).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Open Enable Banking' }))
    expect(onOpenEnableBanking).toHaveBeenCalledTimes(1)
  })

  it('says when Enable Banking could not be opened', async () => {
    const { view } = await setup({ guidance: 'more-banks', onOpenEnableBanking: jest.fn(), openFailed: true })
    expect(view.getByRole('alert')).toHaveTextContent(/Couldn't open the browser/)
  })

  it('says nothing before the list without guidance', async () => {
    const { view } = await setup()
    expect(view.queryByTestId('bank-link-guidance')).not.toBeOnTheScreen()
  })

  it('lists every bank by name when loaded', async () => {
    const { view } = await setup()
    expect(view.getByText('Revolut')).toBeOnTheScreen()
    expect(view.getByText('N26')).toBeOnTheScreen()
  })

  it('filters the list as the user searches', async () => {
    const { view } = await setup()
    await fireEvent.changeText(view.getByLabelText('Search banks'), 'rev')
    expect(view.getByText('Revolut')).toBeOnTheScreen()
    expect(view.queryByText('N26')).not.toBeOnTheScreen()
  })

  it('shows a no-matches message when the search excludes every bank', async () => {
    const { view } = await setup()
    await fireEvent.changeText(view.getByLabelText('Search banks'), 'nonexistent-bank')
    expect(view.getByText('No banks match your search.')).toBeOnTheScreen()
  })

  it('starts a connection when a bank is pressed', async () => {
    const { view, props } = await setup()
    await fireEvent.press(view.getByRole('button', { name: 'Connect Revolut' }))
    expect(props.onSelectBank).toHaveBeenCalledWith(rows[0])
  })

  it('disables every row while a connection is starting', async () => {
    const { view } = await setup({ pendingBankId: '1' })
    expect(view.getByRole('button', { name: 'Connect Revolut' })).toBeDisabled()
    expect(view.getByRole('button', { name: 'Connect N26' })).toBeDisabled()
  })

  it('renders a translated message for each start failure', async () => {
    const { view } = await setup({ startFailure: 'mfa' })
    expect(view.getByRole('alert')).toHaveTextContent(/additional verification/i)
  })

  it('invokes onBack from the back action', async () => {
    const { view, props } = await setup()
    await fireEvent.press(view.getByRole('button', { name: 'Back to bank connections' }))
    expect(props.onBack).toHaveBeenCalledTimes(1)
  })
})
