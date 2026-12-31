import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'
import type { TFunction } from 'i18next'
import { Alert } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { externalDestinations, selfHostingDocs } from './link-policy'
import { openApprovedExternal, openApprovedExternalOrAlert, openExportDownloadOrAlert } from './open-external'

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
  ['help', 'https://docs.wonder.money/en'],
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

describe('openExportDownloadOrAlert', () => {
  let t: TFunction
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  const api = 'https://api.example.test'
  // What the API's S3 client signs: a Signature Version 4 query on the storage's public host.
  const signed = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=KEY%2F20261205%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261205T120000Z&X-Amz-Expires=900&X-Amz-SignedHeaders=host&X-Amz-Signature=abc123'
  const storageLink = `https://files.example.test/exports/wondermoney-export.zip?${signed}`

  beforeAll(async () => {
    t = (await initMobileI18n('en')).t
  })

  beforeEach(() => {
    openURL.mockReset().mockResolvedValue(true)
    openBrowserAsync.mockReset().mockResolvedValue(dismissed)
    alert.mockClear()
  })

  it.each([
    ['a signed link on the storage host', storageLink],
    ['a link on the API\'s own host', `${api}/exports/wondermoney-export.zip`],
  ])('opens %s outside the app', async (_name, url) => {
    await openExportDownloadOrAlert(url, api, t)
    expect(openURL).toHaveBeenCalledWith(url)
    expect(openBrowserAsync).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled()
  })

  it.each([
    ['a signed link to MinIO on localhost', `http://localhost:9000/exports/wondermoney-export.zip?${signed}`, api],
    ['a signed link to storage on a home network', `http://192.168.1.20:9000/exports/wondermoney-export.zip?${signed}`, api],
    ['a signed link to storage on a unique-local IPv6 address', `http://[fd00::20]:9000/exports/wondermoney-export.zip?${signed}`, api],
    ['a link on a home-network API\'s own origin', 'http://10.0.0.5:8080/exports/wondermoney-export.zip', 'http://10.0.0.5:8080'],
  ])('opens %s over plain http, as the app reaches a server there', async (_name, url, apiBase) => {
    await openExportDownloadOrAlert(url, apiBase, t)
    expect(openURL).toHaveBeenCalledWith(url)
    expect(alert).not.toHaveBeenCalled()
  })

  it('opens the link in the in-app browser, without a message, when the system refuses it', async () => {
    openURL.mockRejectedValue(iosRefusal(storageLink))
    await expect(openExportDownloadOrAlert(storageLink, api, t)).resolves.toBeUndefined()
    expect(openBrowserAsync).toHaveBeenCalledWith(storageLink)
    expect(alert).not.toHaveBeenCalled()
  })

  it('never rejects, and tells the person the address, when neither way opens it', async () => {
    openURL.mockRejectedValue(iosRefusal(storageLink))
    openBrowserAsync.mockRejectedValue(new Error('No browser'))
    await expect(openExportDownloadOrAlert(storageLink, api, t)).resolves.toBeUndefined()
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith(t('security.dataExport.openFailedTitle'), expect.stringContaining(storageLink))
  })

  it.each([
    ['a plain address on another host', 'https://evil.example/export.zip'],
    ['a signed link over http to a public host', `http://files.example.test/export.zip?${signed}`],
    ['a signed link over http to a public address', `http://${[203, 0, 113, 7].join('.')}:9000/export.zip?${signed}`],
    ['an unsigned http link on a home network, not the API\'s origin', 'http://192.168.1.20:9000/exports/wondermoney-export.zip'],
    ['a link carrying credentials', `https://user:secret@files.example.test/export.zip?${signed}`],
    ['a link with an empty signature', storageLink.replace('X-Amz-Signature=abc123', 'X-Amz-Signature=')],
    ['another scheme', 'wondermoney://export'],
    ['the API host over http', 'http://api.example.test/exports/wondermoney-export.zip'],
    ['an address that does not parse', 'not a url'],
  ])('opens nothing for %s, and tells the person the address instead', async (_name, url) => {
    await expect(openExportDownloadOrAlert(url, api, t)).resolves.toBeUndefined()
    expect(openURL).not.toHaveBeenCalled()
    expect(openBrowserAsync).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledWith(t('security.dataExport.openFailedTitle'), expect.stringContaining(url))
  })

  it('does not take another host for the API\'s own when the app knows no server', async () => {
    await openExportDownloadOrAlert('https://api.example.test/exports/wondermoney-export.zip', null, t)
    expect(openURL).not.toHaveBeenCalled()
  })

  it('leaves the approved-page list as it was: a signed storage link is still not an approved page', async () => {
    await expect(openApprovedExternal(storageLink)).rejects.toThrow('Unapproved destination')
    expect(openURL).not.toHaveBeenCalled()
  })
})
