import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'
import { Platform, Share } from 'react-native'

import { openControlPanel, pickKeyFile, shareLink } from '../enable-banking-setup-device'

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }))
jest.mock('expo-linking', () => ({ openURL: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(), setStringAsync: jest.fn() }))
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }))
jest.mock('expo-file-system', () => ({ File: jest.fn(), Paths: { cache: 'cache' } }))

const openURL = jest.mocked(Linking.openURL)
const openBrowserAsync = jest.mocked(WebBrowser.openBrowserAsync)
const URL = 'https://enablebanking.com/cp/applications'

describe('openControlPanel', () => {
  const originalOS = Platform.OS
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS })
    openURL.mockReset(); openBrowserAsync.mockReset()
  })

  it('opens Safari on iOS, so the form survives switching back to the app', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios' })
    openURL.mockResolvedValue(true)
    await expect(openControlPanel(URL)).resolves.toBe(true)
    expect(openURL).toHaveBeenCalledWith(URL)
    expect(openBrowserAsync).not.toHaveBeenCalled()
  })

  it('opens a Custom Tab kept in recents on Android', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android' })
    openBrowserAsync.mockResolvedValue({ type: 'opened' } as never)
    await expect(openControlPanel(URL)).resolves.toBe(true)
    expect(openBrowserAsync).toHaveBeenCalledWith(URL, { showInRecents: true })
    expect(openURL).not.toHaveBeenCalled()
  })

  it('says when no browser would open it', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios' })
    openURL.mockRejectedValue(new Error('no browser'))
    await expect(openControlPanel(URL)).resolves.toBe(false)
  })
})

describe('shareLink', () => {
  const originalOS = Platform.OS
  const share = jest.spyOn(Share, 'share')
  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: originalOS })
    share.mockReset()
  })
  const LINK = 'https://app.example.test/en?bankKeyStep=activate'

  it('shares a link on iOS, which AirDrop opens in the computer\'s browser', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios' })
    share.mockResolvedValue({ action: 'sharedAction', activityType: undefined })
    await expect(shareLink(LINK, 'Finish setting up')).resolves.toBe(true)
    expect(share.mock.calls[0]?.[0]).toEqual({ url: LINK })
  })

  it('shares the link as the message on Android', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android' })
    share.mockResolvedValue({ action: 'sharedAction', activityType: undefined })
    await expect(shareLink(LINK, 'Finish setting up')).resolves.toBe(true)
    expect(share.mock.calls[0]?.[0]).toMatchObject({ message: LINK })
  })

  it('says when the share sheet could not open', async () => {
    share.mockRejectedValue(new Error('no sheet'))
    await expect(shareLink(LINK, 'Finish setting up')).resolves.toBe(false)
  })
})

describe('pickKeyFile', () => {
  const getDocument = jest.mocked(DocumentPicker.getDocumentAsync)
  const deleteCopy = jest.fn()
  const text = jest.fn()
  const pick = (size: number) => getDocument.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cache/key.pem', name: 'key.pem', size }] } as never)
  beforeEach(() => {
    getDocument.mockReset(); deleteCopy.mockReset(); text.mockReset().mockResolvedValue('the key')
    jest.mocked(File).mockImplementation(() => ({ delete: deleteCopy, size: 0, text }) as never)
  })

  const originalOS = Platform.OS
  afterEach(() => { Object.defineProperty(Platform, 'OS', { value: originalOS }) })

  // On iOS the file handed over is already a copy; a second would leave the first behind.
  it.each([['ios', false], ['android', true]])('reads the chosen file on %s and deletes the only copy', async (os, copyToCacheDirectory) => {
    Object.defineProperty(Platform, 'OS', { value: os })
    pick(1704)
    await expect(pickKeyFile()).resolves.toEqual({ status: 'picked', name: 'key.pem', text: 'the key' })
    expect(getDocument).toHaveBeenCalledWith({ type: '*/*', copyToCacheDirectory })
    expect(deleteCopy).toHaveBeenCalledTimes(1)
  })

  it('deletes the copy when it cannot be read', async () => {
    pick(1704)
    text.mockRejectedValue(new Error('unreadable'))
    await expect(pickKeyFile()).resolves.toEqual({ status: 'failed' })
    expect(deleteCopy).toHaveBeenCalledTimes(1)
  })

  it('does not read a file far too large to be a key', async () => {
    pick(5_000_000)
    await expect(pickKeyFile()).resolves.toEqual({ status: 'failed' })
    expect(text).not.toHaveBeenCalled()
    expect(deleteCopy).toHaveBeenCalledTimes(1)
  })

  it('tells closing the picker from a failure', async () => {
    getDocument.mockResolvedValue({ canceled: true, assets: null })
    await expect(pickKeyFile()).resolves.toEqual({ status: 'canceled' })
    getDocument.mockRejectedValue(new Error('no picker'))
    await expect(pickKeyFile()).resolves.toEqual({ status: 'failed' })
  })
})
