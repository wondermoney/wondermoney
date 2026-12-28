import { Platform } from 'react-native'

import { createAppAuthAdapter, type BetterAuthClientPort } from './app-auth-adapter'
import { nativeAppIntegrity } from './app-integrity'
import { createSignupAttestation, signupAttestationClientData, type AttestationRequest } from './signup-attestation'

// The native module, as `@expo/app-integrity` exposes it. iOS hashes the client data string itself;
// Android takes the request hash the app computes.
const mockNative = {
  isSupported: true,
  generateKeyAsync: jest.fn(),
  attestKeyAsync: jest.fn(),
  prepareIntegrityTokenProviderAsync: jest.fn(),
  requestIntegrityCheckAsync: jest.fn(),
}
jest.mock('expo', () => ({
  ...jest.requireActual<object>('expo'),
  requireOptionalNativeModule: (name: string) => (name === 'ExpoAppIntegrity' ? {} : null),
}))
jest.mock('@expo/app-integrity', () => mockNative)

const EMAIL = 'ana@example.com'
const CHALLENGE = 'c'.repeat(43)
const sha256 = jest.fn(async (value: string) => `sha256(${value})`)

/** The API's two attestation endpoints, answering a challenge and then a token for a good proof. */
function server(answers: { challenge?: unknown; verify?: { data: unknown; error: unknown } } = {}) {
  return jest.fn<ReturnType<AttestationRequest>, Parameters<AttestationRequest>>(async (path) => {
    if (path === '/app-attestation/challenge') {
      return { data: answers.challenge ?? { challenge: CHALLENGE, cloudProjectNumber: '123456789012', expiresAt: '2026-12-06T12:05:00.000Z' }, error: null }
    }
    if (path === '/app-attestation/verify') return answers.verify ?? { data: { token: 'attestation-token' }, error: null }
    throw new Error(`unexpected ${path}`)
  })
}

const originalOS = Platform.OS
const onPlatform = (os: 'android' | 'ios') => Object.defineProperty(Platform, 'OS', { value: os })

beforeEach(() => {
  mockNative.isSupported = true
  mockNative.generateKeyAsync.mockResolvedValue('key-id')
  mockNative.attestKeyAsync.mockResolvedValue('attestation-object')
  mockNative.prepareIntegrityTokenProviderAsync.mockResolvedValue(undefined)
  mockNative.requestIntegrityCheckAsync.mockResolvedValue('integrity-token')
})

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOS })
  jest.clearAllMocks()
})

describe('sign-up attestation', () => {
  it('on iOS, attests the challenge and address with a new App Attest key and answers the server\'s token', async () => {
    onPlatform('ios')
    const request = server()

    const token = await createSignupAttestation(request, nativeAppIntegrity(), sha256)(' Ana@Example.com ')

    expect(token).toBe('attestation-token')
    expect(request.mock.calls[0]?.[1].body).toEqual({ platform: 'ios' })
    expect(mockNative.attestKeyAsync).toHaveBeenCalledWith('key-id', signupAttestationClientData(CHALLENGE, EMAIL))
    expect(request.mock.calls[1]?.[1].body).toEqual({
      platform: 'ios', challenge: CHALLENGE, email: 'Ana@Example.com', keyId: 'key-id', attestation: 'attestation-object',
    })
  })

  it('on Android, prepares Play Integrity for the server\'s Cloud project and asks for a token over the hash of the challenge and address', async () => {
    onPlatform('android')
    const request = server()

    const token = await createSignupAttestation(request, nativeAppIntegrity(), sha256)(EMAIL)

    expect(token).toBe('attestation-token')
    expect(mockNative.prepareIntegrityTokenProviderAsync).toHaveBeenCalledWith('123456789012')
    expect(mockNative.requestIntegrityCheckAsync).toHaveBeenCalledWith(`sha256(${signupAttestationClientData(CHALLENGE, EMAIL)})`)
    expect(request.mock.calls[1]?.[1].body).toEqual({ platform: 'android', challenge: CHALLENGE, email: EMAIL, integrityToken: 'integrity-token' })
  })

  it('does nothing on a server that asks for no attestation, or one from before it (404)', async () => {
    onPlatform('ios')
    const offersNone = server({ challenge: { challenge: null } })
    const tooOld = jest.fn(async () => ({ data: null, error: { status: 404 } }))

    await expect(createSignupAttestation(offersNone, nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()
    await expect(createSignupAttestation(tooOld, nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()
    expect(mockNative.generateKeyAsync).not.toHaveBeenCalled()
  })

  it('answers no token when the device cannot attest, Apple or Google fails, or the server refuses the proof', async () => {
    onPlatform('ios')
    mockNative.isSupported = false
    await expect(createSignupAttestation(server(), nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()

    mockNative.isSupported = true
    mockNative.attestKeyAsync.mockRejectedValueOnce(Object.assign(new Error('Server unavailable'), { code: 'ERR_APP_INTEGRITY_SERVER_UNAVAILABLE' }))
    await expect(createSignupAttestation(server(), nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()

    const refused = server({ verify: { data: null, error: { status: 403, code: 'APP_ATTESTATION_FAILED' } } })
    await expect(createSignupAttestation(refused, nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()

    onPlatform('android')
    mockNative.prepareIntegrityTokenProviderAsync.mockRejectedValueOnce(new Error('PLAY_STORE_NOT_FOUND'))
    await expect(createSignupAttestation(server(), nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()
  })

  it('does nothing on a platform without attestation', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web' })

    expect(nativeAppIntegrity()).toBeNull()
    await expect(createSignupAttestation(server(), nativeAppIntegrity(), sha256)(EMAIL)).resolves.toBeNull()
  })
})

describe('signing up with an attestation', () => {
  const clientWith = (request: AttestationRequest, signUpEmail: jest.Mock) => ({
    getSession: jest.fn(async () => ({ data: null, error: null })),
    signIn: { email: jest.fn(), social: jest.fn() },
    signUp: { email: signUpEmail },
    signOut: jest.fn(),
    sendVerificationEmail: jest.fn(),
    changePassword: jest.fn(),
    twoFactor: { enable: jest.fn(), disable: jest.fn(), verifyTotp: jest.fn(), verifyBackupCode: jest.fn() },
    $fetch: request,
  }) as unknown as BetterAuthClientPort

  it('challenges, attests and signs up with the token in x-app-attestation, beside the language', async () => {
    onPlatform('ios')
    const request = server()
    const signUpEmail = jest.fn().mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const client = clientWith(request, signUpEmail)
    const adapter = createAppAuthAdapter(client, undefined, createSignupAttestation(client.$fetch, nativeAppIntegrity(), sha256))

    await expect(adapter.signUp(EMAIL, 'pw12345678', 'pt')).resolves.toEqual({ status: 'accepted' })

    expect(request.mock.calls.map(([path]) => path)).toEqual(['/app-attestation/challenge', '/app-attestation/verify'])
    expect(signUpEmail.mock.calls[0][0].fetchOptions.headers).toEqual({ 'Accept-Language': 'pt', 'x-app-attestation': 'attestation-token' })
  })

  it('signs up without a token when the device has none, and says so when the server needs one', async () => {
    onPlatform('ios')
    mockNative.isSupported = false
    const signUpEmail = jest.fn().mockResolvedValue({ data: null, error: { status: 403, code: 'APP_ATTESTATION_REQUIRED' } })
    const client = clientWith(server(), signUpEmail)
    const adapter = createAppAuthAdapter(client, undefined, createSignupAttestation(client.$fetch, nativeAppIntegrity(), sha256))

    await expect(adapter.signUp(EMAIL, 'pw12345678')).resolves.toEqual({ status: 'app-check-failed' })

    expect(signUpEmail.mock.calls[0][0]).not.toHaveProperty('fetchOptions')
  })
})
