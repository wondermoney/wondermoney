import { act, fireEvent, render } from '@testing-library/react-native'
import { useEffect } from 'react'
import { I18nextProvider } from 'react-i18next'
import { Alert, AppState, BackHandler, Keyboard, Platform, Text, TextInput } from 'react-native'

import { Modal } from '@/components/ui/modal'
import { initMobileI18n } from '@/lib/i18n'
import { afterUnlock, isAppCovered } from '@/lib/security/app-cover'
import { guardAlertsWhileLocked } from '@/lib/security/guard-alerts'

import { AppLockGate } from './app-lock-gate'

const mockUnlock = jest.fn()
let mockAppLock: { isLoaded: boolean; enabled: boolean; locked: boolean; unlock: typeof mockUnlock } = {
  isLoaded: true, enabled: false, locked: false, unlock: mockUnlock,
}

jest.mock('react-native-keyboard-controller', () => ({
  ...jest.requireActual<object>('react-native-keyboard-controller/jest'),
  RCTOverKeyboardView: jest.requireActual<typeof import('react-native')>('react-native').View,
}))
jest.mock('@/components/providers/app-lock-provider', () => ({ useAppLock: () => mockAppLock }))

async function renderGate() {
  const i18n = await initMobileI18n('en')
  return render(<I18nextProvider i18n={i18n}><AppLockGate><Text>Protected content</Text></AppLockGate></I18nextProvider>)
}

describe('AppLockGate', () => {
  beforeEach(() => { mockUnlock.mockReset() })

  it('renders nothing while the preference is still loading', async () => {
    mockAppLock = { isLoaded: false, enabled: false, locked: false, unlock: mockUnlock }
    const view = await renderGate()
    expect(view.toJSON()).toBeNull()
  })

  it('renders children when app lock is disabled', async () => {
    mockAppLock = { isLoaded: true, enabled: false, locked: false, unlock: mockUnlock }
    const view = await renderGate()
    expect(view.getByText('Protected content')).toBeOnTheScreen()
  })

  it('renders children when enabled but currently unlocked', async () => {
    mockAppLock = { isLoaded: true, enabled: true, locked: false, unlock: mockUnlock }
    const view = await renderGate()
    expect(view.getByText('Protected content')).toBeOnTheScreen()
  })

  it('blocks children behind a lock screen when enabled and locked', async () => {
    mockAppLock = { isLoaded: true, enabled: true, locked: true, unlock: mockUnlock }
    const view = await renderGate()
    expect(view.queryByText('Protected content')).not.toBeOnTheScreen()
    expect(view.getByText('WonderMoney is locked')).toBeOnTheScreen()
  })

  it('unlocks via the gate and clears a prior failure on retry', async () => {
    mockAppLock = { isLoaded: true, enabled: true, locked: true, unlock: mockUnlock }
    mockUnlock.mockResolvedValueOnce(false)
    const view = await renderGate()
    await fireEvent.press(view.getByRole('button', { name: 'Unlock' }))
    expect(mockUnlock).toHaveBeenCalledWith('Unlock WonderMoney')
    expect(view.getByRole('alert')).toHaveTextContent(/could not unlock/i)

    mockUnlock.mockResolvedValueOnce(true)
    await fireEvent.press(view.getByRole('button', { name: 'Unlock' }))
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
  })

  it('recovers from a thrown biometric error instead of leaving the button stuck pending', async () => {
    mockAppLock = { isLoaded: true, enabled: true, locked: true, unlock: mockUnlock }
    mockUnlock.mockRejectedValueOnce(new Error('native keychain error'))
    const view = await renderGate()

    await fireEvent.press(view.getByRole('button', { name: 'Unlock' }))
    expect(view.getByRole('alert')).toHaveTextContent(/could not unlock/i)

    mockUnlock.mockResolvedValueOnce(true)
    await fireEvent.press(view.getByRole('button', { name: 'Unlock' }))
    expect(mockUnlock).toHaveBeenCalledTimes(2)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
  })
})

describe('AppLockGate over an open page', () => {
  const open = { isLoaded: true, enabled: true, locked: false, unlock: mockUnlock }
  const mounted = jest.fn()
  const nativeAlert = jest.fn()

  function Page({ sheet }: { sheet: boolean }) {
    useEffect(() => {
      mounted()
    }, [])
    return (
      <>
        <TextInput accessibilityLabel="Amount" />
        <Modal visible={sheet}><TextInput accessibilityLabel="Note" /></Modal>
      </>
    )
  }

  async function renderPage(sheet = false) {
    const i18n = await initMobileI18n('en')
    const tree = (withSheet: boolean) => <I18nextProvider i18n={i18n}><AppLockGate><Page sheet={withSheet} /></AppLockGate></I18nextProvider>
    mockAppLock = open
    const view = await render(tree(sheet))
    const set = async (locked: boolean, withSheet = sheet) => {
      mockAppLock = { ...open, locked }
      await view.rerender(tree(withSheet))
    }
    return { view, set }
  }

  beforeAll(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(nativeAlert)
    guardAlertsWhileLocked()
  })
  beforeEach(() => {
    mounted.mockClear()
    nativeAlert.mockClear()
  })
  afterEach(() => { jest.replaceProperty(Platform, 'OS', 'ios') })

  it('mounts no page before the first unlock', async () => {
    const { set } = await renderPage()
    mounted.mockClear()
    await set(true)
    const i18n = await initMobileI18n('en')
    const fresh = await render(<I18nextProvider i18n={i18n}><AppLockGate><Page sheet={false} /></AppLockGate></I18nextProvider>)
    expect(mounted).not.toHaveBeenCalled()
    expect(fresh.queryByLabelText('Amount', { includeHiddenElements: true })).toBeNull()
  })

  it.each(['ios', 'android'] as const)('keeps the page and an open sheet under the lock screen, and gives them back (%s)', async (os) => {
    jest.replaceProperty(Platform, 'OS', os)
    const dismiss = jest.spyOn(Keyboard, 'dismiss')
    const { view, set } = await renderPage(true)
    const amount = view.getByLabelText('Amount')
    const note = view.getByLabelText('Note')

    await set(true)
    // Not for a finger, VoiceOver or TalkBack, and the keyboard is gone.
    expect(view.queryByLabelText('Amount')).toBeNull()
    expect(view.getByTestId('app-lock-cover')).toBeOnTheScreen()
    // One lock screen in the sheet, one above everything.
    expect(view.getAllByText('WonderMoney is locked', { includeHiddenElements: true })).toHaveLength(2)
    expect(view.getByText('WonderMoney is locked')).toBeOnTheScreen()
    expect(dismiss).toHaveBeenCalled()
    expect(isAppCovered()).toBe(true)

    await set(false)
    expect(view.queryByText('WonderMoney is locked')).toBeNull()
    expect(view.queryByTestId('app-lock-cover')).toBeNull()
    expect(view.getByLabelText('Amount')).toBe(amount)
    expect(view.getByLabelText('Note')).toBe(note)
    expect(mounted).toHaveBeenCalledTimes(1)
    expect(isAppCovered()).toBe(false)
  })

  it('opens a sheet and an alert of the page only after the unlock', async () => {
    const { view, set } = await renderPage()
    await set(true)
    await set(true, true)
    await act(async () => { Alert.alert('Could not save') })
    expect(view.queryByLabelText('Note', { includeHiddenElements: true })).toBeNull()
    expect(nativeAlert).not.toHaveBeenCalled()

    await set(false, true)
    expect(view.getByLabelText('Note')).toBeOnTheScreen()
    expect(nativeAlert).toHaveBeenCalledWith('Could not save', undefined, expect.anything(), expect.anything())
    await act(async () => { nativeAlert.mock.lastCall?.[2][0].onPress() })
  })

  describe('with an alert open, which iOS keeps in a window of its own', () => {
    type Listener = (state: string) => void
    let change: Listener
    beforeEach(() => {
      jest.mocked(AppState.addEventListener).mockImplementation(((_event: string, listener: Listener) => {
        change = listener
        return { remove: () => undefined }
      }) as never)
    })
    afterEach(() => {
      jest.mocked(AppState.addEventListener).mockImplementation(() => ({ remove: () => undefined }) as never)
    })

    const closeAlert = () => act(async () => { nativeAlert.mock.lastCall?.[2][0].onPress() })

    async function renderWithAlert(sheet = false) {
      const page = await renderPage(sheet)
      const overlays = () => page.view.container.queryAll((element) => element.type === 'RNSFullWindowOverlay')
      expect(overlays()).toHaveLength(0)
      await act(async () => { Alert.alert('Delete?') })
      return { ...page, overlays, held: () => overlays().map((overlay) => overlay.props.accessibilityContainerViewIsModal) }
    }

    it('has an empty cover ready, adds a filled one as the app locks, and removes both after the unlock', async () => {
      const { view, set, overlays, held } = await renderWithAlert()
      // VoiceOver still reads the alert.
      const [ready] = overlays()
      expect(ready.children).toHaveLength(0)
      expect(held()).toEqual([false])

      await set(true)
      // The app's window, the one that was ready, and the one of this moment.
      expect(overlays()).toHaveLength(3)
      expect(overlays()[1]).toBe(ready)
      for (const overlay of overlays()) expect(overlay.children).toHaveLength(1)
      // VoiceOver is held in the last, and finds one lock screen.
      expect(held()).toEqual([false, false, true])
      expect(view.getAllByText('WonderMoney is locked')).toHaveLength(1)

      await set(false)
      expect(overlays()).toEqual([ready])
      expect(ready.children).toHaveLength(0)
      expect(held()).toEqual([false])
      await closeAlert()
      expect(overlays()).toHaveLength(0)
    })

    it('puts the covers up again when the app is back', async () => {
      const { view, set, overlays, held } = await renderWithAlert()
      await set(true)
      const before = overlays()
      await act(async () => { change('active') })
      expect(overlays()).toHaveLength(3)
      for (const overlay of overlays()) expect(before).not.toContain(overlay)
      expect(held()).toEqual([false, false, true])

      await set(false)
      expect(view.queryByText('WonderMoney is locked', { includeHiddenElements: true })).toBeNull()
      await closeAlert()
      expect(overlays()).toHaveLength(0)
    })

    it('leaves one cover, which VoiceOver is held in, when the alert closes while locked', async () => {
      const { view, set, overlays, held } = await renderWithAlert()
      await set(true)
      await closeAlert()
      expect(overlays()).toHaveLength(1)
      expect(held()).toEqual([true])
      expect(view.getAllByText('WonderMoney is locked')).toHaveLength(1)
      // The alert is asked again after the unlock.
      await set(false)
      await closeAlert()
      expect(overlays()).toHaveLength(0)
    })

    it('does not hold VoiceOver in an open sheet under the alert either', async () => {
      const { view, set } = await renderWithAlert(true)
      await set(true)
      const holding = view.container.queryAll((element) => element.props.accessibilityViewIsModal === true || element.props.accessibilityContainerViewIsModal === true)
      expect(holding).toHaveLength(1)
      await set(false)
      await closeAlert()
    })
  })

  it('leaves the app with Back on Android, and never reaches the page', async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => undefined)
    const { view, set } = await renderPage()
    await set(true)
    const dialog = view.container.queryAll((element) => element.type === 'Modal')[0]
    await fireEvent(dialog, 'requestClose')
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('forgets the page, and what waited for the unlock, when the session ends while locked', async () => {
    const { view, set } = await renderPage()
    const waiting = jest.fn()
    const dropped = jest.fn()
    const confirmed = jest.fn()
    await act(async () => { Alert.alert('Delete?', undefined, [{ text: 'Delete', onPress: confirmed }]) })
    await set(true)
    afterUnlock(waiting, dropped)
    await view.unmount()
    expect(isAppCovered()).toBe(false)
    expect(dropped).toHaveBeenCalledTimes(1)
    await act(async () => { nativeAlert.mock.lastCall?.[2][0].onPress() })
    expect(confirmed).not.toHaveBeenCalled()

    const { view: next, set: setNext } = await renderPage()
    await setNext(true)
    await setNext(false)
    expect(waiting).not.toHaveBeenCalled()
    await next.unmount()
  })
})
