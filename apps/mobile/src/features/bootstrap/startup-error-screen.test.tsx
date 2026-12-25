import { act, fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { AppProviders } from '@/components/providers/app-providers'
import { ServerSwitchProvider } from '@/components/providers/server-switch-provider'
import { initMobileI18n } from '@/lib/i18n'
import { checkServer } from '@/lib/server/server-connection'

import { StartupErrorScreen } from './startup-error-screen'

jest.mock('@/lib/server/server-connection', () => ({
  ...jest.requireActual('@/lib/server/server-connection'),
  checkServer: jest.fn(),
}))
jest.mock('@/features/auth/scan-pairing-qr', () => ({ ScanPairingQr: () => null }))

const switchServer = jest.fn(async () => undefined)
const server = { apiBaseUrl: 'https://api.example.test', usesDefaultServer: true, switchServer }

describe('StartupErrorScreen', () => {
  beforeEach(() => { switchServer.mockClear() })

  it('names the server, retries first, and lets someone choose another', async () => {
    jest.mocked(checkServer).mockResolvedValue({ status: 'ok' } as never)
    const onRetry = jest.fn()
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <ServerSwitchProvider value={server}><StartupErrorScreen onRetry={onRetry} /></ServerSwitchProvider>
      </I18nextProvider>,
    )
    expect(view.getByRole('alert')).toHaveTextContent('Could not load the app')
    expect(view.getByText("The server at api.example.test can't be reached. Check your connection, then try again.")).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    await fireEvent.press(view.getByRole('button', { name: 'Use a different server' }))
    await fireEvent.changeText(view.getByLabelText('Server address'), 'money.example.com')
    await act(async () => { await fireEvent.press(view.getByRole('button', { name: 'Connect' })) })

    expect(switchServer).toHaveBeenCalledWith('https://money.example.com')
  })

  it('goes back from choosing a server to the error', async () => {
    const i18n = await initMobileI18n('en')
    const view = await render(
      <I18nextProvider i18n={i18n}>
        <ServerSwitchProvider value={server}><StartupErrorScreen onRetry={jest.fn()} /></ServerSwitchProvider>
      </I18nextProvider>,
    )
    await fireEvent.press(view.getByRole('button', { name: 'Use a different server' }))
    await fireEvent.press(view.getByRole('button', { name: 'Back' }))
    expect(view.getByRole('button', { name: 'Retry' })).toBeOnTheScreen()
  })

  it('is what a first launch shows when the session cannot be read', async () => {
    const lifecycle = {
      state: { status: 'recoverable-error' } as const,
      start: async () => undefined,
      dispose: async () => undefined,
      subscribe: () => () => undefined,
    }
    const view = await render(
      <ServerSwitchProvider value={server}>
        <AppProviders createSessionLifecycle={() => lifecycle} locale="en">{null}</AppProviders>
      </ServerSwitchProvider>,
    )
    expect(await view.findByRole('button', { name: 'Use a different server' })).toBeOnTheScreen()
  })
})
