import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import ConnectServerRoute from './connect-server'

const mockPairing = { minAppVersion: null as string | null, pair: jest.fn(), reset: jest.fn(), status: 'idle' }

jest.mock('expo-router', () => ({
  useRouter: () => ({ canGoBack: () => true, back: jest.fn() }),
}))

jest.mock('@/features/auth/use-pairing', () => ({
  usePairing: () => mockPairing,
}))

jest.mock('@/components/providers/server-switch-provider', () => ({
  useServerSwitch: () => ({ apiBaseUrl: 'https://api.example.test', usesDefaultServer: true, switchServer: jest.fn() }),
}))

jest.mock('@/features/auth/scan-pairing-qr', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text } = require('react-native')
  return { ScanPairingQr: ({ visible }: { visible: boolean }) => (visible ? <Text>camera-open</Text> : null) }
})

async function renderRoute() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><ConnectServerRoute /></I18nextProvider>)
}

describe('ConnectServerRoute', () => {
  beforeEach(() => {
    mockPairing.status = 'idle'
  })

  it('takes a server address and names the one in use', async () => {
    const view = await renderRoute()
    expect(view.getByRole('header', { name: 'Connect your server' })).toBeOnTheScreen()
    expect(view.getByLabelText('Server address')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Connect' })).toBeOnTheScreen()
    expect(view.getByText('Server: api.example.test')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it('says what the pairing code is before opening the camera', async () => {
    const view = await renderRoute()
    expect(view.getByText(/open Settings → Security/)).toBeOnTheScreen()
    expect(view.queryByText('camera-open')).toBeNull()

    await fireEvent.press(view.getByRole('button', { name: 'Scan pairing code' }))
    expect(view.getByText('camera-open')).toBeOnTheScreen()
  })

  it('says when a pairing is under way', async () => {
    mockPairing.status = 'pairing'
    const view = await renderRoute()
    expect(view.getByRole('alert', { name: 'Connecting to the server…' })).toBeOnTheScreen()
  })
})
