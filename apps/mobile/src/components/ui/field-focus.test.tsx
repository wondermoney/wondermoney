import { act, fireEvent, render, screen } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { I18nextProvider } from 'react-i18next'
import { DeviceEventEmitter, Keyboard, TextInput } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { PersonMenu } from '@/components/shell/top-bar'
import { PairingConfirm } from '@/features/auth/pairing-confirm'
import { ScanPairingQr } from '@/features/auth/scan-pairing-qr'
import { initMobileI18n } from '@/lib/i18n'

import { PageHeader } from './page-header'

jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }))

const noop = () => undefined
const pairing = { cancel: noop, confirm: async () => 'paired' as const, pending: { code: 'abcdefghijklmnop', server: 'https://api.example.test' } }

/** The Modals of their own, beside the bottom sheets, that can open while a text field has focus. */
const MODALS: [string, { tree: ReactElement; trigger?: string; content: string }][] = [
  ['the person menu', {
    tree: <PersonMenu email={null} name="Ana" onOpenAppearance={noop} onOpenHelp={noop} onOpenSettings={noop} onSignOut={noop} theme={null} version={null} />,
    trigger: 'Open user menu',
    content: 'Sign out',
  }],
  ['a page’s help', { tree: <PageHeader helpText="What this page is for" title="Screener" />, trigger: 'What this page is for', content: 'What this page is for' }],
  ['the pairing scanner', { tree: <ScanPairingQr onClose={noop} onScanned={noop} visible />, content: 'Scan the QR code' }],
  ['the pairing confirmation', { tree: <PairingConfirm pairing={pairing} />, content: 'Confirm this server' }],
]

describe.each(MODALS)('%s', (_, { content, tree, trigger }) => {
  let focused: object | null = null
  let dismiss: jest.SpyInstance

  beforeEach(() => {
    focused = null
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => focused as never)
    dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => { focused = null })
  })

  afterEach(() => jest.restoreAllMocks())

  const open = async () => {
    const i18n = await initMobileI18n('en')
    await render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <I18nextProvider i18n={i18n}>{tree}</I18nextProvider>
      </SafeAreaProvider>,
    )
    if (trigger) await fireEvent.press(screen.getByLabelText(trigger))
  }
  const shown = () => screen.queryByText(content) !== null

  it('takes the focus from a field first, and shows once the keyboard starts to hide', async () => {
    focused = {}
    await open()
    expect(dismiss).toHaveBeenCalledTimes(1)
    expect(shown()).toBe(false)

    await act(async () => { DeviceEventEmitter.emit('keyboardWillHide', {}) })
    expect(shown()).toBe(true)
  })

  it('shows at once with no field focused', async () => {
    await open()
    expect(dismiss).not.toHaveBeenCalled()
    expect(shown()).toBe(true)
  })
})
