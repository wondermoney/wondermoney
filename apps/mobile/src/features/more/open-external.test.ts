import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'
import type { TFunction } from 'i18next'
import { Alert } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { externalDestinations, selfHostingDocs } from './link-policy'
import { openApprovedExternal, openApprovedExternalOrAlert } from './open-external'

jest.mock('expo-linking', () => ({ openURL: jest.fn() }))
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))

const openURL = jest.mocked(Linking.openURL)
const openBrowserAsync = jest.mocked(WebBrowser.openBrowserAsync)
// The mock leaves out the module's enums; 'dismiss' is WebBrowserResultType.DISMISS.
const dismissed = { type: 'dismiss' } as WebBrowser.WebBrowserResult
// iOS's rejection, as Sentry recorded it (#830).
const iosRefusal = (url: string) => new Error(`Unable to open URL: ${url}`)

const pages = [
  ['privacy policy', externalDestinations.privacy],
  ['terms', externalDestinations.terms],
  ['help', externalDestinations.help],
  ["what's new", externalDestinations.whatsNew],
] as const

describe('openApprovedExternal', () => {
  beforeEach(() => {
    openURL.mockReset().mockResolvedValue(true)
    openBrowserAsync.mockReset().mockResolvedValue(dismissed)
  })

  it.each(pages)('opens the %s outside the app when the system takes it', async (_name, url) => {
    await openApprovedExternal(url)
    expect(openURL).toHaveBeenCalledWith(url)
    expect(openBrowserAsync).not.toHaveBeenCalled()
  })

  it.each(pages)('opens the %s in the in-app browser when iOS refuses the link', async (_name, url) => {
    openURL.mockRejectedValue(iosRefusal(url))
    await expect(openApprovedExternal(url)).resolves.toBeUndefined()
    expect(openBrowserAsync).toHaveBeenCalledWith(url)
  })

  it('rejects when neither the system nor the in-app browser opens the page', async () => {
    openURL.mockRejectedValue(iosRefusal(externalDestinations.privacy))
    openBrowserAsync.mockRejectedValue(new Error('No browser'))
    await expect(openApprovedExternal(externalDestinations.privacy)).rejects.toThrow()
  })

  it.each([
    'https://evil.example/',
    `${externalDestinations.privacy}?next=https://evil.example/`,
    'http://docs.wonder.money/about/privacy-policy',
    'mailto:support@wonder.money',
  ])('refuses %s before trying either way to open it', async (url) => {
    await expect(openApprovedExternal(url)).rejects.toThrow('Unapproved destination')
    expect(openURL).not.toHaveBeenCalled()
    expect(openBrowserAsync).not.toHaveBeenCalled()
  })
})

describe('openApprovedExternalOrAlert', () => {
  let t: TFunction
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)

  beforeAll(async () => {
    t = (await initMobileI18n('en')).t
  })

  beforeEach(() => {
    openURL.mockReset().mockResolvedValue(true)
    openBrowserAsync.mockReset().mockResolvedValue(dismissed)
    alert.mockClear()
  })

  it('falls back to the in-app browser without a message', async () => {
    openURL.mockRejectedValue(iosRefusal(selfHostingDocs.en))
    await openApprovedExternalOrAlert(selfHostingDocs.en, t)
    expect(openBrowserAsync).toHaveBeenCalledWith(selfHostingDocs.en)
    expect(alert).not.toHaveBeenCalled()
  })

  it('never rejects, and tells the person the address, when both ways fail', async () => {
    openURL.mockRejectedValue(iosRefusal(externalDestinations.privacy))
    openBrowserAsync.mockRejectedValue(new Error('No browser'))
    await expect(openApprovedExternalOrAlert(externalDestinations.privacy, t)).resolves.toBeUndefined()
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith(
      t('externalLink.failedTitle'),
      expect.stringContaining(externalDestinations.privacy),
    )
  })

  it('opens nothing and says nothing for an unapproved destination', async () => {
    await expect(openApprovedExternalOrAlert('https://evil.example/', t)).resolves.toBeUndefined()
    expect(openURL).not.toHaveBeenCalled()
    expect(openBrowserAsync).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled()
  })
})
