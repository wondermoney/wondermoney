import { ApiError } from '@/lib/api/errors'
import { ANALYTICS_BANK_KEY_SETUP_STEPS } from '@wondermoney/shared/analytics'
import enMessages from '@/lib/i18n/resources/en.json'
import esMessages from '@/lib/i18n/resources/es.json'
import itMessages from '@/lib/i18n/resources/it.json'
import ptMessages from '@/lib/i18n/resources/pt-PT.json'

import {
  classifyEnableBankingSetupFailure,
  ENABLE_BANKING_SETUP_STEP,
  ENABLE_BANKING_SETUP_STEPS,
  enableBankingControlPanelValues,
  enableBankingSetupFailureLanding,
  enableBankingSetupFailureMessageKey,
  enableBankingSetupStepNumber,
  type EnableBankingSetupFailureReason,
  failureAsksForCode,
  failureNeedsNewCertificate,
  extractApplicationId,
  initialEnableBankingSetupStep,
  nextEnableBankingSetupStep,
  pendingCertificateExpiry,
  pendingCertificatePem,
  previousEnableBankingSetupStep,
  sessionTooOldForSetup,
} from '../enable-banking-setup-view-model'

const httpError = (status: number, serverCode?: string) => new ApiError('http', status, serverCode ? { serverCode } : undefined)

const lookup = (messages: unknown, key: string): unknown => key.split('.').reduce<unknown>(
  (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
  messages,
)

describe('Enable Banking setup steps', () => {
  it('keeps the web wizard\'s five steps, in order, under the analytics catalogue\'s ids', () => {
    expect(ENABLE_BANKING_SETUP_STEPS).toEqual([...ANALYTICS_BANK_KEY_SETUP_STEPS])
    expect(ENABLE_BANKING_SETUP_STEP).toEqual({
      signIn: 'sign_in',
      createApplication: 'create_application',
      activate: 'activate',
      applicationId: 'application_id',
      chooseBank: 'done',
    })
  })

  it('numbers the steps from 1 and walks them forwards and back', () => {
    expect(enableBankingSetupStepNumber('sign_in')).toBe(1)
    expect(enableBankingSetupStepNumber('application_id')).toBe(4)
    expect(nextEnableBankingSetupStep('sign_in')).toBe('create_application')
    // Pasting the ID moves on by activating; the bank list is the connect screen's.
    expect(nextEnableBankingSetupStep('application_id')).toBe('application_id')
    expect(previousEnableBankingSetupStep('activate')).toBe('create_application')
    expect(previousEnableBankingSetupStep('sign_in')).toBeNull()
  })

  it('starts at signing in when the person has no key and none waiting', () => {
    expect(initialEnableBankingSetupStep(undefined)).toBe('sign_in')
    expect(initialEnableBankingSetupStep(null)).toBe('sign_in')
    expect(initialEnableBankingSetupStep({ status: 'revoked', pending: null })).toBe('sign_in')
  })

  it('resumes at pasting the application ID from the server\'s pending certificate', () => {
    const pending = { applicationId: null, status: 'pending' as const, pending: { expiresAt: '2026-12-03T10:00:00.000Z' } }
    expect(initialEnableBankingSetupStep(pending)).toBe('application_id')
    expect(pendingCertificateExpiry(pending)).toBe('2026-12-03T10:00:00.000Z')
    // A replacement for an invalid key waits the same way.
    expect(initialEnableBankingSetupStep({ status: 'invalid', pending: { expiresAt: '2026-12-03T10:00:00.000Z' } })).toBe('application_id')
  })

  it('never opens on the bank list, which is the connect screen\'s', () => {
    expect(initialEnableBankingSetupStep({ status: 'active', pending: null })).toBe('sign_in')
    expect(pendingCertificateExpiry({ status: 'active', pending: null })).toBeNull()
  })

  it('asks for a new sign-in before step 1 when the session would go stale during the setup', () => {
    const now = Date.parse('2026-11-26T12:00:00.000Z')
    expect(sessionTooOldForSetup('2026-11-26T11:00:00.000Z', now)).toBe(false)
    expect(sessionTooOldForSetup('2026-11-25T14:00:00.000Z', now)).toBe(false)
    // 23 hours old: still under the server's 24, but the setup could outlast it.
    expect(sessionTooOldForSetup('2026-11-25T13:00:00.000Z', now)).toBe(true)
    expect(sessionTooOldForSetup('2026-11-20T12:00:00.000Z', now)).toBe(true)
    // Unknown reads as fresh: the server still answers session_not_fresh if not.
    expect(sessionTooOldForSetup(null, now)).toBe(false)
    expect(sessionTooOldForSetup('not a date', now)).toBe(false)
  })

  it('lists the Control Panel values in the form\'s order, with the person\'s email for data protection', () => {
    const setup = {
      applicationDescription: 'Personal use: reads my own bank accounts into WonderMoney.',
      applicationName: 'WonderMoney',
      privacyUrl: 'https://docs.example.test/privacy',
      redirectUrl: 'https://api.example.test/v1/banking/enable-banking/callback',
      termsUrl: 'https://docs.example.test/terms',
    }
    expect(enableBankingControlPanelValues(null, 'person@example.test')).toEqual([])
    expect(enableBankingControlPanelValues(setup, ' person@example.test ')).toEqual([
      { field: 'name', value: 'WonderMoney' },
      { field: 'redirectUrl', value: 'https://api.example.test/v1/banking/enable-banking/callback' },
      { field: 'description', value: 'Personal use: reads my own bank accounts into WonderMoney.' },
      { field: 'gdprEmail', value: 'person@example.test' },
      { field: 'privacyUrl', value: 'https://docs.example.test/privacy' },
      { field: 'termsUrl', value: 'https://docs.example.test/terms' },
    ])
    // Without the email known yet, its row is left out rather than shown empty.
    expect(enableBankingControlPanelValues(setup, null).map(({ field }) => field))
      .toEqual(['name', 'redirectUrl', 'description', 'privacyUrl', 'termsUrl'])
    expect(enableBankingControlPanelValues(setup, '  ').map(({ field }) => field)).not.toContain('gdprEmail')
  })

  it.each([
    ['the ID alone', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'],
    ['the ID with spaces and a line break', '  6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab\n', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'],
    ['the ID beside its label', 'Application ID: 6B1B3C2A-4E9D-4F2A-9C1B-1234567890AB (copy)', '6B1B3C2A-4E9D-4F2A-9C1B-1234567890AB'],
    ['an ID broken by a line break', '6b1b3c2a-4e9d-4f2a-\n9c1b-1234567890ab', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'],
    ['the first of two IDs', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab 3fa85f64-5717-4562-b3fc-2c963f66afa6', '6b1b3c2a-4e9d-4f2a-9c1b-1234567890ab'],
    ['no ID', 'My WonderMoney app', null],
    ['half an ID', '6b1b3c2a-4e9d', null],
  ])('reads the application ID from %s', (_case, raw, expected) => {
    expect(extractApplicationId(raw)).toBe(expected)
  })

  it('hands out the waiting certificate the server keeps, and none without one', () => {
    const certificatePem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n'
    expect(pendingCertificatePem({ status: 'pending', pending: { certificatePem, expiresAt: '2026-12-03T10:00:00.000Z' } })).toBe(certificatePem)
    expect(pendingCertificatePem({ status: 'pending', pending: { certificatePem: null, expiresAt: '2026-12-03T10:00:00.000Z' } })).toBeNull()
    expect(pendingCertificatePem({ status: 'pending', pending: { expiresAt: '2026-12-03T10:00:00.000Z' } })).toBeNull()
    expect(pendingCertificatePem(undefined)).toBeNull()
  })
})

describe('classifyEnableBankingSetupFailure', () => {
  it.each([
    ['enable_banking_application_not_found', 400, 'application-not-found', null],
    ['enable_banking_application_sandbox', 400, 'sandbox', 'create_application'],
    ['enable_banking_application_not_activated', 400, 'not-activated', 'activate'],
    ['enable_banking_credential_refused', 400, 'refused', null],
    ['enable_banking_pending_credential_missing', 409, 'pending-missing', 'create_application'],
    ['totp_required', 403, 'totp-required', null],
    ['invalid_totp', 403, 'invalid-totp', null],
    ['session_not_fresh', 403, 'session-not-fresh', null],
  ] as const)('%s reads as %s, fixed at step %s', (code, status, reason, revisit) => {
    expect(classifyEnableBankingSetupFailure(httpError(status, code))).toEqual({ reason, revisit })
  })

  it('reads the rest by status and kind', () => {
    expect(classifyEnableBankingSetupFailure(httpError(429))).toEqual({ reason: 'rate-limited', revisit: null })
    expect(classifyEnableBankingSetupFailure(httpError(502))).toEqual({ reason: 'unavailable', revisit: null })
    expect(classifyEnableBankingSetupFailure(httpError(400, 'validation_failed'))).toEqual({ reason: 'general', revisit: null })
    expect(classifyEnableBankingSetupFailure(new ApiError('demo-forbidden', 403))).toEqual({ reason: 'demo', revisit: null })
    expect(classifyEnableBankingSetupFailure(new ApiError('household-read-only', 403))).toEqual({ reason: 'read-only', revisit: null })
    expect(classifyEnableBankingSetupFailure(new ApiError('network'))).toEqual({ reason: 'network', revisit: null })
    expect(classifyEnableBankingSetupFailure(new ApiError('auth-session', 401))).toEqual({ reason: 'general', revisit: null })
    expect(classifyEnableBankingSetupFailure(new Error('boom'))).toEqual({ reason: 'general', revisit: null })
  })

  it('explains an unknown application on the application-ID step and a refusal on the activate step, never at creating a certificate', () => {
    expect(enableBankingSetupFailureLanding('application-not-found')).toBe('application_id')
    expect(enableBankingSetupFailureLanding('refused')).toBe('activate')
    expect(enableBankingSetupFailureLanding('sandbox')).toBeNull()
    for (const code of ['enable_banking_application_not_found', 'enable_banking_credential_refused']) {
      const failure = classifyEnableBankingSetupFailure(httpError(400, code))
      expect(failure.revisit).not.toBe('create_application')
      expect(enableBankingSetupFailureLanding(failure.reason)).not.toBe('create_application')
      expect(failureNeedsNewCertificate(failure.reason)).toBe(false)
    }
  })

  it('asks for the authenticator code only when the server did, and a new certificate only when the old one is gone', () => {
    expect(failureAsksForCode('totp-required')).toBe(true)
    expect(failureAsksForCode('invalid-totp')).toBe(true)
    expect(failureAsksForCode('session-not-fresh')).toBe(false)
    expect(failureNeedsNewCertificate('pending-missing')).toBe(true)
    expect(failureNeedsNewCertificate('sandbox')).toBe(false)
  })

  const reasons: EnableBankingSetupFailureReason[] = [
    'application-not-found', 'sandbox', 'not-activated', 'refused', 'pending-missing', 'totp-required',
    'invalid-totp', 'session-not-fresh', 'rate-limited', 'demo', 'read-only', 'network', 'unavailable', 'general',
  ]

  it.each([['en', enMessages], ['es', esMessages], ['pt-PT', ptMessages], ['it', itMessages]] as const)(
    'gives every failure its own message in %s',
    (_locale, messages) => {
      const texts = reasons.map((reason) => lookup(messages, enableBankingSetupFailureMessageKey(reason)))
      // The view-only refusal is the app's one shared message (household-read-only.test.ts).
      expect(lookup(messages, enableBankingSetupFailureMessageKey('read-only'))).toBe('$t(common.householdReadOnly)')
      texts.forEach((text) => expect(typeof text).toBe('string'))
      expect(new Set(texts).size).toBe(reasons.length)
    },
  )

  it.each([['es', esMessages], ['pt-PT', ptMessages], ['it', itMessages]] as const)(
    'has every step title in %s',
    (_locale, messages) => {
      for (const step of ENABLE_BANKING_SETUP_STEPS) {
        expect(typeof lookup(messages, `banking.keySetup.steps.${step}`)).toBe('string')
      }
    },
  )
})
