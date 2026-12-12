type BankSyncCredentials = 'instance' | 'user'

/**
 * Whether the signed-in person can link a bank: with an active Enable Banking key of their own,
 * or when the server's shared credential covers their household (`bankSyncCredentials` on the
 * profile). Otherwise the connect screen sets up a key (`enable-banking-setup.tsx`), and says why
 * when the server has a shared credential that serves another household. A household the shared
 * credential covers never sees the setup.
 */
export type BankLinkCredentialState =
  | { status: 'loading' }
  /**
   * `source` is the key new links use: the person's own whenever it is active. `banksLinked`, for
   * their own key only, counts the banks already linked with it (`GET
   * /v1/user/enable-banking-credential`); absent from an older API.
   */
  | { banksLinked?: number; source: 'own' | 'instance'; status: 'ready' }
  | { sharedUnavailable: boolean; status: 'credential-required' }

export type BankLinkCredentialInput = {
  /** This household's answer from the profile; undefined from an older server or on error. */
  callerCredentials: BankSyncCredentials | undefined
  callerLoading: boolean
  /** The server's answer from `GET /v1/instance`. */
  instanceCredentials: BankSyncCredentials | undefined
  ownCredentialActive: boolean
  ownCredentialLoading: boolean
  /** The banks already linked with the person's own key; undefined from an older API. */
  ownBanksLinked?: number
}

export function resolveBankLinkCredential(input: BankLinkCredentialInput): BankLinkCredentialState {
  if (input.ownCredentialActive) {
    return input.ownBanksLinked === undefined
      ? { source: 'own', status: 'ready' }
      : { banksLinked: input.ownBanksLinked, source: 'own', status: 'ready' }
  }
  if (input.callerCredentials === 'instance') return { source: 'instance', status: 'ready' }
  if (input.ownCredentialLoading || input.callerLoading) return { status: 'loading' }
  return { sharedUnavailable: input.instanceCredentials === 'instance', status: 'credential-required' }
}

/**
 * What the connect screen says before the bank list. A restricted Enable Banking application, the
 * free personal one each person registers, shares only the accounts linked to it in Enable
 * Banking's Control Panel, and strips every other account from the consent. Its activation links
 * one bank, so the first link should be that bank (`first-bank`); every later bank, or a new
 * account at a bank already used, has to be linked there first, with “Link more accounts”
 * (`more-banks`).
 *
 * Only for the person's own key: the server's shared credential is its operator's to manage. A
 * key activated just now has no bank linked with it yet, whatever an older API says; otherwise an
 * API that does not count the banks gets no guidance rather than a guess.
 */
export type BankLinkGuidance = 'first-bank' | 'more-banks'

export function resolveBankLinkGuidance(credential: BankLinkCredentialState, keyActivated: boolean): BankLinkGuidance | null {
  if (credential.status !== 'ready' || credential.source !== 'own') return null
  if (keyActivated) return 'first-bank'
  if (credential.banksLinked === undefined) return null
  return credential.banksLinked === 0 ? 'first-bank' : 'more-banks'
}
