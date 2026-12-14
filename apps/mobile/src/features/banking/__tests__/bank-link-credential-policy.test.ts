import { resolveBankLinkCredential, resolveBankLinkGuidance } from '../bank-link-credential-policy'

const settled = {
  callerCredentials: 'user' as const,
  callerLoading: false,
  instanceCredentials: 'user' as const,
  ownCredentialActive: false,
  ownCredentialLoading: false,
}

describe('resolveBankLinkCredential', () => {
  it('opens the bank list for a household the server\'s shared credential covers', () => {
    expect(resolveBankLinkCredential({ ...settled, callerCredentials: 'instance', instanceCredentials: 'instance' }))
      .toEqual({ source: 'instance', status: 'ready' })
  })

  it('opens the bank list with an active key of the user\'s own, whatever the server offers', () => {
    expect(resolveBankLinkCredential({ ...settled, callerLoading: true, ownCredentialActive: true })).toEqual({ source: 'own', status: 'ready' })
    expect(resolveBankLinkCredential({ ...settled, callerCredentials: 'instance', ownCredentialActive: true, ownBanksLinked: 2 }))
      .toEqual({ banksLinked: 2, source: 'own', status: 'ready' })
  })

  it('asks for a key when neither is available', () => {
    expect(resolveBankLinkCredential(settled)).toEqual({ sharedUnavailable: false, status: 'credential-required' })
  })

  it('says why a key is still needed when the shared credential serves another household', () => {
    expect(resolveBankLinkCredential({ ...settled, instanceCredentials: 'instance' }))
      .toEqual({ sharedUnavailable: true, status: 'credential-required' })
  })

  it('waits while either answer is loading', () => {
    expect(resolveBankLinkCredential({ ...settled, ownCredentialLoading: true })).toEqual({ status: 'loading' })
    expect(resolveBankLinkCredential({ ...settled, callerLoading: true })).toEqual({ status: 'loading' })
  })

  it('treats an older server without the per-caller answer as needing the user\'s own key', () => {
    expect(resolveBankLinkCredential({ ...settled, callerCredentials: undefined, instanceCredentials: undefined }))
      .toEqual({ sharedUnavailable: false, status: 'credential-required' })
  })
})

describe('resolveBankLinkGuidance', () => {
  it('asks for the bank linked at activation on the first link with the person\'s own key', () => {
    expect(resolveBankLinkGuidance({ banksLinked: 0, source: 'own', status: 'ready' }, false)).toBe('first-bank')
  })

  it('asks to link a later bank in Enable Banking first', () => {
    expect(resolveBankLinkGuidance({ banksLinked: 1, source: 'own', status: 'ready' }, false)).toBe('more-banks')
    expect(resolveBankLinkGuidance({ banksLinked: 4, source: 'own', status: 'ready' }, false)).toBe('more-banks')
  })

  it('treats a key activated just now as having no bank, whatever an older API says', () => {
    expect(resolveBankLinkGuidance({ source: 'own', status: 'ready' }, true)).toBe('first-bank')
  })

  it('says nothing when an older API does not count the banks', () => {
    expect(resolveBankLinkGuidance({ source: 'own', status: 'ready' }, false)).toBeNull()
  })

  it('says nothing for the server\'s shared key, or before a key is ready', () => {
    expect(resolveBankLinkGuidance({ source: 'instance', status: 'ready' }, false)).toBeNull()
    expect(resolveBankLinkGuidance({ source: 'instance', status: 'ready' }, true)).toBeNull()
    expect(resolveBankLinkGuidance({ status: 'loading' }, false)).toBeNull()
    expect(resolveBankLinkGuidance({ sharedUnavailable: false, status: 'credential-required' }, false)).toBeNull()
  })
})
