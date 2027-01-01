import { APP_ENVIRONMENTS } from '@/lib/env/env'

import {
  buildFeedbackMailDestination,
  buildSupportMailDestination,
  externalDestinations,
  helpDocsUrl,
  isApprovedExternalDestination,
  selfHostingDocs,
  selfHostingDocsUrl,
  whatsNewDocs,
  whatsNewUrl,
} from './link-policy'

describe('More exact destination policy', () => {
  it('accepts only the canonical production privacy and terms URLs', () => {
    expect(isApprovedExternalDestination(externalDestinations.privacy)).toBe(true)
    expect(isApprovedExternalDestination(externalDestinations.terms)).toBe(true)
  })

  it.each([
    'http://docs.wonder.money/about/privacy-policy',
    'https://user:pass@docs.wonder.money/about/privacy-policy',
    'https://docs.wonder.money.evil.test/about/privacy-policy',
    'https://evil.docs.wonder.money/about/privacy-policy',
    'https://docs.wonder.money:444/about/privacy-policy',
    'https://docs.wonder.money:443/about/privacy-policy',
    'https://docs.wonder.money/about/privacy-policy/',
    'https://docs.wonder.money/about/privacy-policy?next=evil',
    'https://docs.wonder.money/about/privacy-policy#section',
    'https://docs.wonder.money/about/other',
    'not a url',
  ])('rejects hostile or non-exact destination %s', (candidate) => {
    expect(isApprovedExternalDestination(candidate)).toBe(false)
  })

  it('builds support mail only from fixed recipient and approved display fields', () => {
    const destination = buildSupportMailDestination({ version: '1.0.0', environment: 'staging' })
    expect(destination).toBe(
      'mailto:support@wonder.money?subject=WonderMoney%20support&body=App%20version%3A%201.0.0%0AEnvironment%3A%20staging',
    )
    expect(destination).not.toMatch(/token|account|device|api|supabase|user/i)
    expect(buildSupportMailDestination({ version: 'bad value', environment: 'staging' })).toBeNull()
    expect(buildSupportMailDestination({ version: '1.0.0', environment: 'preview' as never })).toBeNull()
  })

  // Store builds are `production`; without it, neither action can open the mail app (#980, #2728).
  it.each(APP_ENVIRONMENTS)('gives a support and a feedback address in the %s environment', (environment) => {
    const info = { version: '1.0.0', environment }
    for (const destination of [buildSupportMailDestination(info), buildFeedbackMailDestination(info, { category: 'bug', message: 'x' })]) {
      expect(destination).toMatch(/^mailto:support@wonder\.money\?/)
      expect(destination).toContain(encodeURIComponent(`Environment: ${environment}`))
    }
  })

  it('builds feedback mail with the category and message, alongside the approved version/environment', () => {
    const destination = buildFeedbackMailDestination(
      { version: '1.0.0', environment: 'staging' },
      { category: 'bug', message: 'The app crashes on launch' },
    )
    expect(destination).toBe(
      'mailto:support@wonder.money?subject=WonderMoney%20feedback%3A%20Bug'
      + '&body=Category%3A%20Bug%0A%0AThe%20app%20crashes%20on%20launch%0A%0AApp%20version%3A%201.0.0%0AEnvironment%3A%20staging',
    )
    expect(destination).not.toMatch(/token|account|device|api|supabase|user|email/i)
  })

  it.each(['bug', 'feature_request', 'other'] as const)('labels the %s category in the subject', (category) => {
    const destination = buildFeedbackMailDestination({ version: '1.0.0', environment: 'local' }, { category, message: 'x' })
    expect(destination).toContain('subject=WonderMoney%20feedback')
  })

  it('trims the message and rejects an empty one', () => {
    const trimmed = buildFeedbackMailDestination({ version: '1.0.0', environment: 'local' }, { category: 'other', message: '  hi  ' })
    expect(trimmed).toContain(encodeURIComponent('hi'))
    expect(buildFeedbackMailDestination({ version: '1.0.0', environment: 'local' }, { category: 'other', message: '   ' })).toBeNull()
  })

  it('rejects an unapproved version or environment, same as support mail', () => {
    expect(buildFeedbackMailDestination({ version: 'bad value', environment: 'staging' }, { category: 'bug', message: 'x' })).toBeNull()
    expect(buildFeedbackMailDestination({ version: '1.0.0', environment: 'preview' as never }, { category: 'bug', message: 'x' })).toBeNull()
  })
})

describe('Help destination', () => {
  it.each([
    ['it', 'it'],
    ['it_IT', 'it'],
    ['pt-PT', 'pt'],
    ['es', 'es'],
    ['en', 'en'],
    ['de', 'de'],
    ['fr', 'fr'],
    ['nl', 'en'],
    ['unknown', 'en'],
  ])('opens %s in the approved %s docs', (locale, expected) => {
    const url = helpDocsUrl(locale)
    expect(url).toBe(`https://docs.wonder.money/${expected}`)
    expect(isApprovedExternalDestination(url)).toBe(true)
  })

  it('only approves exact docs destinations', () => {
    expect(isApprovedExternalDestination('https://docs.wonder.money/nl')).toBe(false)
    expect(isApprovedExternalDestination('https://docs.wonder.money/it?next=evil')).toBe(false)
  })
})

describe("What's new destination", () => {
  it.each([
    ['en', 'en'],
    ['pt-PT', 'pt'],
    ['es', 'es'],
    ['it', 'it'],
    ['de', 'de'],
    ['fr', 'fr'],
    ['nl', 'en'],
  ])('sends %s to the release pages in the %s docs', (locale, expected) => {
    expect(whatsNewUrl(locale)).toBe(`https://docs.wonder.money/${expected}/docs/whats-new`)
  })

  it('approves those pages and nothing near them', () => {
    for (const url of Object.values(whatsNewDocs)) expect(isApprovedExternalDestination(url)).toBe(true)
    expect(isApprovedExternalDestination('https://docs.wonder.money/nl/docs/whats-new')).toBe(false)
    expect(isApprovedExternalDestination('https://docs.wonder.money/en/docs/whats-new/v1-48-0')).toBe(false)
  })
})

describe('self-hosting docs destination', () => {
  it.each([
    ['en', selfHostingDocs.en],
    ['pt-PT', selfHostingDocs.pt],
    ['pt', selfHostingDocs.pt],
    ['es', selfHostingDocs.es],
    ['nl', selfHostingDocs.en],
    ['it', 'https://docs.wonder.money/it/docs/self-hosting'],
    ['fr', 'https://docs.wonder.money/fr/docs/self-hosting'],
    ['de', 'https://docs.wonder.money/de/docs/self-hosting'],
  ])('sends %s to its docs language', (locale, expected) => {
    expect(selfHostingDocsUrl(locale)).toBe(expected)
  })

  it('approves each docs language and nothing near it', () => {
    for (const url of Object.values(selfHostingDocs)) expect(isApprovedExternalDestination(url)).toBe(true)
    expect(isApprovedExternalDestination('https://docs.wonder.money/nl/docs/self-hosting')).toBe(false)
  })
})
