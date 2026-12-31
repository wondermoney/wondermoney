import { getInstallReferrerAsync } from 'expo-application'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import { PLAY_DEADLINE_MS, PLAY_TRIES, playInstallSource, sourceFromReferrer } from './install-source'
import { readTelemetryPreferences } from './telemetry-preference'

jest.mock('expo-application', () => ({ getInstallReferrerAsync: jest.fn() }))
jest.mock('expo-secure-store', () => ({ getItem: jest.fn(), setItem: jest.fn() }))
jest.mock('./telemetry-preference', () => ({ readTelemetryPreferences: jest.fn() }))

const original = Platform.OS
const referrer = 'utm_source=toolMortgage&utm_campaign=footer'
const choice = (analytics: boolean) => jest.mocked(readTelemetryPreferences).mockReturnValue({
  analytics, crashReports: false, stored: { analytics: true, crashReports: false }, unsaved: [],
})

beforeEach(() => {
  jest.resetAllMocks()
  Platform.OS = 'android'
  choice(true)
  jest.mocked(SecureStore.getItem).mockReturnValue(null)
  jest.mocked(getInstallReferrerAsync).mockResolvedValue(referrer)
})
afterEach(() => { Platform.OS = original })

describe('the tag', () => {
  it.each(['homepage_hero', 'homepage_faq', 'footer'])('names a known page from %s', (position) => {
    expect(sourceFromReferrer(`utm_source=pageHome&utm_campaign=${position}`)).toBe('pageHome')
  })

  it.each([
    ['percent-encoded', encodeURIComponent(referrer)],
    ['with parameters Play adds', `${referrer}&utm_medium=referral&gclid=abc-123&utm_content=`],
    ['in another order', 'utm_campaign=footer&utm_source=toolMortgage'],
    ['encoded, with a parameter added after it', `${encodeURIComponent(referrer)}&gclid=abc`],
  ])('is read %s', (_case, value) => {
    expect(sourceFromReferrer(value)).toBe('toolMortgage')
  })

  it.each([
    ['empty', ''],
    ['an organic install', 'utm_source=google-play&utm_medium=organic'],
    ['a position the website has not', 'utm_source=toolMortgage&utm_campaign=other'],
    ['no position', 'utm_source=toolMortgage'],
    ['a page the website has not', 'utm_source=someIdentifier&utm_campaign=footer'],
    ['a second page', `${referrer}&utm_source=pageHome`],
    ['the same position twice', `${referrer}&utm_campaign=footer`],
    ['a second page hidden in an encoded value', `${referrer}&x=1%26utm_source%3DpageHome`],
    ['encoded twice', encodeURIComponent(encodeURIComponent(referrer))],
    ['broken encoding', `${referrer}&x=%E0%A4%A`],
  ])('is dropped: %s', (_case, value) => {
    expect(sourceFromReferrer(value)).toBeUndefined()
  })
})

describe('the install source', () => {
  it('is closed on iOS, with analytics off, and once an account has used it', () => {
    expect(playInstallSource.isOpen()).toBe(true)
    choice(false)
    expect(playInstallSource.isOpen()).toBe(false)
    choice(true)
    Platform.OS = 'ios'
    expect(playInstallSource.isOpen()).toBe(false)
    Platform.OS = 'android'
    jest.mocked(SecureStore.setItem).mockImplementation((_key, value) => { jest.mocked(SecureStore.getItem).mockReturnValue(value) })
    playInstallSource.close()
    expect(playInstallSource.isOpen()).toBe(false)
    expect(getInstallReferrerAsync).not.toHaveBeenCalled()
  })

  it('stores nothing by being read, so a sign-up that does not get through can ask again', async () => {
    await expect(playInstallSource.read()).resolves.toBe('toolMortgage')
    expect(SecureStore.setItem).not.toHaveBeenCalled()
    expect(playInstallSource.isOpen()).toBe(true)
  })

  it('drops the answer when analytics is turned off while Play answers', async () => {
    const pending = playInstallSource.read()
    choice(false)
    await expect(pending).resolves.toBeUndefined()
  })

  it('asks again when Play fails, a bounded number of times', async () => {
    jest.mocked(getInstallReferrerAsync).mockRejectedValueOnce(new Error('disconnected'))
    await expect(playInstallSource.read()).resolves.toBe('toolMortgage')

    jest.mocked(getInstallReferrerAsync).mockReset().mockRejectedValue(new Error('no service'))
    await expect(playInstallSource.read()).resolves.toBeUndefined()
    expect(getInstallReferrerAsync).toHaveBeenCalledTimes(PLAY_TRIES)
  })

  it('waits for a slow Play, but does not hold a sign-up for one that never answers', async () => {
    jest.useFakeTimers()
    try {
      jest.mocked(getInstallReferrerAsync).mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(referrer), 1_000) }))
      const slow = playInstallSource.read()
      await jest.advanceTimersByTimeAsync(1_000)
      await expect(slow).resolves.toBe('toolMortgage')

      jest.mocked(getInstallReferrerAsync).mockReturnValueOnce(new Promise(() => undefined))
      const silent = playInstallSource.read()
      await jest.advanceTimersByTimeAsync(PLAY_DEADLINE_MS)
      await expect(silent).resolves.toBeUndefined()
    } finally {
      jest.useRealTimers()
    }
  })
})
