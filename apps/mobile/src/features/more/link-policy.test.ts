import {
  buildFeedbackMailDestination,
  buildSupportMailDestination,
  externalDestinations,
  isApprovedExternalDestination,
  selfHostingDocs,
  selfHostingDocsUrl,
} from './link-policy'

describe('More exact destination policy', () => {
  it('uses the maintained release notes instead of Canny', () => {
    expect(externalDestinations.whatsNew).toBe('https://github.com/wondermoney/wondermoney/releases')
  })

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

  it('builds support and feedback mail in the production environment', () => {
    const info = { version: '1.0.0', environment: 'production' } as const
    expect(buildSupportMailDestination(info)).toContain('mailto:support@wonder.money?')
    expect(buildFeedbackMailDestination(info, { category: 'bug', message: 'A problem' })).toContain('Environment%3A%20production')
  })

  it('builds support mail only from fixed recipient and approved display fields', () => {
    const destination = buildSupportMailDestination({ version: '1.0.0', environment: 'staging' })
    expect(destination).toBe(
      'mailto:support@wonder.money?subject=WonderMoney%20support&body=App%20version%3A%201.0.0%0AEnvironment%3A%20staging',
    )
    expect(destination).not.toMatch(/token|account|device|api|supabase|user/i)
    expect(buildSupportMailDestination({ version: 'bad value', environment: 'staging' })).toBeNull()
    expect(buildSupportMailDestination({ version: '1.0.0', environment: 'unrecognised' as never })).toBeNull()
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
    expect(buildFeedbackMailDestination({ version: '1.0.0', environment: 'unrecognised' as never }, { category: 'bug', message: 'x' })).toBeNull()
  })
})

describe('self-hosting docs destination', () => {
  it.each([
    ['en', selfHostingDocs.en],
    ['pt-PT', selfHostingDocs.pt],
    ['pt', selfHostingDocs.pt],
    ['es', selfHostingDocs.es],
    ['fr', selfHostingDocs.en],
    // The docs are in en, pt and es only.
    ['it', selfHostingDocs.en],
  ])('sends %s to its docs language', (locale, expected) => {
    expect(selfHostingDocsUrl(locale)).toBe(expected)
  })

  it('approves each docs language and nothing near it', () => {
    for (const url of Object.values(selfHostingDocs)) expect(isApprovedExternalDestination(url)).toBe(true)
    expect(isApprovedExternalDestination('https://docs.wonder.money/fr/docs/self-hosting')).toBe(false)
  })
})
