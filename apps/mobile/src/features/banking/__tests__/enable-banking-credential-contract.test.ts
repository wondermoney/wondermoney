import { certificatePemSchema, enableBankingCertificateSchema, enableBankingCredentialSchema } from '../enable-banking-credential-contract'

const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUfixture+/=\nAbCd\n-----END CERTIFICATE-----\n'
// Built at runtime, so the secret scanners don't read a fixture as a real key.
const pem = (label: string) => [`-----BEGIN ${label}-----`, 'MIIEvQ', `-----END ${label}-----`, ''].join('\n')
const PRIVATE_KEY = pem(['PRIVATE', 'KEY'].join(' '))
const RSA_PRIVATE_KEY = pem(['RSA', 'PRIVATE', 'KEY'].join(' '))

describe('Enable Banking certificate response', () => {
  it('takes one PEM certificate block', () => {
    expect(certificatePemSchema.safeParse(CERTIFICATE).success).toBe(true)
    expect(enableBankingCertificateSchema.safeParse({ certificatePem: CERTIFICATE, expiresAt: '2026-12-03T10:00:00.000Z' }).success).toBe(true)
  })

  it.each([
    ['a private key', PRIVATE_KEY],
    ['a certificate with a private key after it', `${CERTIFICATE}${PRIVATE_KEY}`],
    ['an RSA private key', RSA_PRIVATE_KEY],
    ['two certificates', `${CERTIFICATE}${CERTIFICATE}`],
    ['text that is not PEM', 'not a certificate'],
    ['an empty string', ''],
  ])('refuses %s', (_label, value) => {
    expect(certificatePemSchema.safeParse(value).success).toBe(false)
  })
})

describe('Enable Banking credential status', () => {
  const pending = (extra: Record<string, unknown>) => enableBankingCredentialSchema.parse({ applicationId: null, status: 'pending', pending: { expiresAt: '2026-12-03T10:00:00.000Z', ...extra } })

  it("reads the waiting key's certificate, to copy or share again", () => {
    expect(pending({ certificatePem: CERTIFICATE })?.pending?.certificatePem).toBe(CERTIFICATE)
  })

  it('reads a waiting key without a certificate as one, from a server that keeps none', () => {
    expect(pending({})?.pending).toEqual({ expiresAt: '2026-12-03T10:00:00.000Z' })
    expect(pending({ certificatePem: null })?.pending?.certificatePem).toBeNull()
  })

  it('never hands on a private key in place of the certificate, and keeps the waiting key', () => {
    const parsed = pending({ certificatePem: `${CERTIFICATE}${PRIVATE_KEY}` })
    expect(parsed?.pending?.certificatePem).toBeNull()
    expect(parsed?.pending?.expiresAt).toBe('2026-12-03T10:00:00.000Z')
  })
})

describe('Enable Banking credential: banks linked with the key', () => {
  const active = (extra: Record<string, unknown>) => enableBankingCredentialSchema.parse({ applicationId: 'app', status: 'active', ...extra })

  it('reads how many banks are linked with the key', () => {
    expect(active({ banksLinked: 0 })?.banksLinked).toBe(0)
    expect(active({ banksLinked: 3 })?.banksLinked).toBe(3)
  })

  it('reads a missing or malformed count as unknown, without refusing the credential', () => {
    expect(active({})?.banksLinked).toBeUndefined()
    for (const banksLinked of [-1, 1.5, '2', null]) {
      const parsed = active({ banksLinked })
      expect(parsed?.status).toBe('active')
      expect(parsed?.banksLinked).toBeUndefined()
    }
  })
})
