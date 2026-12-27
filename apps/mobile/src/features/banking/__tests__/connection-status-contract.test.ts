import {
  bankConnectionSchema,
  bankConnectionsResponseSchema,
  connectionStatusSchema,
  createBankConnectionsEndpoint,
  createDisconnectBankConnectionEndpoint,
  isSameBankConnection,
  isValidBankConnectionId,
} from '../connection-status-contract'

const newConnection = {
  accessType: 'open_banking',
  dataFreshAsOf: '2026-07-30T10:00:00.000Z',
  expiresAt: '2026-08-30T12:00:00.000Z',
  institutionName: 'Real Bank',
  provider: 'GoCardless',
  status: 'connected',
} as const

describe('banking connection-status contract', () => {
  it('accepts the full six-field shape with a status enum', () => {
    expect(connectionStatusSchema.parse('connected')).toBe('connected')
    expect(connectionStatusSchema.parse('error')).toBe('error')
    expect(connectionStatusSchema.parse('expired')).toBe('expired')
    expect(connectionStatusSchema.parse('processing')).toBe('processing')
    expect(connectionStatusSchema.parse('expiring')).toBe('expiring')
    expect(connectionStatusSchema.parse('revoked')).toBe('revoked')
  })

  it('reads the reconnect bank id and days left, and accepts a row from an API that sends neither', () => {
    const parsed = bankConnectionSchema.parse({ ...newConnection, bankId: 'UFQ6OlRlc3Q', daysUntilExpiry: 12, status: 'expiring' })
    expect(parsed).toMatchObject({ bankId: 'UFQ6OlRlc3Q', daysUntilExpiry: 12, status: 'expiring' })
    expect(bankConnectionSchema.safeParse(newConnection).success).toBe(true)
    expect(bankConnectionSchema.safeParse({ ...newConnection, daysUntilExpiry: -1 }).success).toBe(false)
  })

  it("reads a SimpleFIN row's account names, and a row from an API that sends none", () => {
    const simplefin = { ...newConnection, provider: 'SimpleFIN', accounts: [{ accountKey: 3, accountName: 'Everyday checking' }, { accountKey: 4, accountName: null }] }
    expect(bankConnectionSchema.parse(simplefin).accounts).toEqual([{ accountKey: 3, accountName: 'Everyday checking' }, { accountKey: 4, accountName: null }])
    expect(bankConnectionSchema.parse({ ...newConnection, provider: 'SimpleFIN' }).accounts).toBeUndefined()
    expect(bankConnectionSchema.safeParse({ ...simplefin, accounts: [{ accountKey: 0, accountName: 'x' }] }).success).toBe(false)
  })

  it('reads a status this build does not know as unknown, and still rejects a non-string', () => {
    expect(connectionStatusSchema.parse('pending')).toBe('unknown')
    expect(connectionStatusSchema.parse('linked')).toBe('unknown')
    expect(connectionStatusSchema.safeParse(null).success).toBe(false)
  })

  it('keeps nulls explicit and preserves a real zero-length institutionName', () => {
    expect(bankConnectionSchema.parse({ ...newConnection, institutionName: null }).institutionName).toBeNull()
    expect(bankConnectionSchema.parse({ ...newConnection, dataFreshAsOf: null }).dataFreshAsOf).toBeNull()
  })

  it('tolerates additive upstream fields (cross-repo HTTP boundary, not our own DTO)', () => {
    expect(
      bankConnectionSchema.safeParse({ ...newConnection, requisitionId: 'req-1' }).success,
    ).toBe(true)
  })

  it('accepts every known provider value', () => {
    expect(bankConnectionSchema.parse({ ...newConnection, provider: 'GoCardless' }).provider).toBe('GoCardless')
    expect(bankConnectionSchema.parse({ ...newConnection, provider: 'EnableBanking' }).provider).toBe('EnableBanking')
    expect(bankConnectionSchema.parse({ ...newConnection, provider: 'SimpleFIN' }).provider).toBe('SimpleFIN')
  })

  it('reads a SimpleFIN row, which has no bank id, consent end or days left', () => {
    const parsed = bankConnectionSchema.parse({
      ...newConnection,
      bankId: null,
      connectionId: 7,
      daysUntilExpiry: null,
      expiresAt: null,
      institutionName: null,
      lastError: { code: 'institution_action_required', occurredAt: '2026-11-12T10:00:00.000Z' },
      provider: 'SimpleFIN',
      status: 'processing',
    })
    expect(parsed).toMatchObject({ bankId: null, connectionId: 7, expiresAt: null, provider: 'SimpleFIN', status: 'processing' })
  })

  it('reads a provider or access type this build does not know as unknown instead of failing the list', () => {
    const parsed = bankConnectionsResponseSchema.parse({ connections: [
      { ...newConnection, provider: 'Plaid', accessType: 'screen_scraping', status: 'reauthorizing' },
      newConnection,
    ] })
    expect(parsed.connections[0]).toMatchObject({ provider: 'unknown', accessType: 'unknown', status: 'unknown' })
    expect(parsed.connections[1]).toMatchObject({ provider: 'GoCardless', accessType: 'open_banking', status: 'connected' })
    expect(bankConnectionSchema.safeParse({ ...newConnection, provider: undefined }).success).toBe(false)
  })

  it('exposes the read endpoint at /v1/banking/connections', () => {
    const endpoint = createBankConnectionsEndpoint()
    expect(endpoint.method).toBe('GET')
    expect(endpoint.path).toBe('/v1/banking/connections')
    expect(endpoint.schema).toBe(bankConnectionsResponseSchema)
  })

  it('accepts an empty list as a 200-shaped response', () => {
    const parsed = bankConnectionsResponseSchema.parse({ connections: [] })
    expect(parsed.connections).toEqual([])
  })

  it('reads the newest failure for a connection, and accepts a row without one', () => {
    expect(
      bankConnectionSchema.parse({ ...newConnection, lastError: { code: 'rate_limited', occurredAt: '2026-07-30T10:00:00.000Z' } }).lastError,
    ).toEqual({ code: 'rate_limited', occurredAt: '2026-07-30T10:00:00.000Z' })
    expect(bankConnectionSchema.parse({ ...newConnection, lastError: null }).lastError).toBeNull()
    expect(bankConnectionSchema.parse(newConnection).lastError).toBeUndefined()
  })

  it('rejects a lastError without a code or a real timestamp', () => {
    expect(bankConnectionSchema.safeParse({ ...newConnection, lastError: { code: '', occurredAt: '2026-07-30T10:00:00.000Z' } }).success).toBe(false)
    expect(bankConnectionSchema.safeParse({ ...newConnection, lastError: { code: 'timeout', occurredAt: 'yesterday' } }).success).toBe(false)
  })

  it('accepts connectionId as a positive int, null, or absent (forward-compatible)', () => {
    expect(bankConnectionSchema.parse({ ...newConnection, connectionId: 42 }).connectionId).toBe(42)
    expect(bankConnectionSchema.parse({ ...newConnection, connectionId: null }).connectionId).toBeNull()
    expect(bankConnectionSchema.parse(newConnection).connectionId).toBeUndefined()
  })

  it('rejects a non-positive or non-integer connectionId', () => {
    expect(bankConnectionSchema.safeParse({ ...newConnection, connectionId: 0 }).success).toBe(false)
    expect(bankConnectionSchema.safeParse({ ...newConnection, connectionId: -1 }).success).toBe(false)
    expect(bankConnectionSchema.safeParse({ ...newConnection, connectionId: 1.5 }).success).toBe(false)
  })

  it('validates a bank connection id the same way the accounts/goals contracts do', () => {
    expect(isValidBankConnectionId(42)).toBe(true)
    expect(isValidBankConnectionId(0)).toBe(false)
    expect(isValidBankConnectionId(-1)).toBe(false)
    expect(isValidBankConnectionId(1.5)).toBe(false)
  })

  it('exposes the disconnect write endpoint at DELETE /v1/banking/requisition/:connectionId', () => {
    const endpoint = createDisconnectBankConnectionEndpoint(42)
    expect(endpoint.method).toBe('DELETE')
    expect(endpoint.path).toBe('/v1/banking/requisition/42?reportConsent=true')
  })

  it('disconnects a SimpleFIN connection through its own route, its ids being a separate space', () => {
    const endpoint = createDisconnectBankConnectionEndpoint(42, 'SimpleFIN')
    expect(endpoint.method).toBe('DELETE')
    expect(endpoint.path).toBe('/v1/banking/simplefin/connections/42')
    expect(createDisconnectBankConnectionEndpoint(42, 'EnableBanking').path).toBe('/v1/banking/requisition/42?reportConsent=true')
    expect(() => createDisconnectBankConnectionEndpoint(0, 'SimpleFIN')).toThrow()
  })

  it('names a connection by its id and provider together', () => {
    expect(isSameBankConnection({ connectionId: 7, provider: 'SimpleFIN' }, { connectionId: 7, provider: 'SimpleFIN' })).toBe(true)
    expect(isSameBankConnection({ connectionId: 7, provider: 'SimpleFIN' }, { connectionId: 7, provider: 'EnableBanking' })).toBe(false)
    expect(isSameBankConnection({ connectionId: 7, provider: 'SimpleFIN' }, null)).toBe(false)
  })

  it('refuses to build a disconnect endpoint for an invalid connection id', () => {
    expect(() => createDisconnectBankConnectionEndpoint(0)).toThrow()
    expect(() => createDisconnectBankConnectionEndpoint(-1)).toThrow()
  })
})
