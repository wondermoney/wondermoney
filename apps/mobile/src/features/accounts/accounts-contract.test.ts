import {
  accountDetailResponseSchema,
  accountSummarySchema,
  accountUpdateWriteSchema,
  accountsEndpoint,
  accountsResponseSchema,
  createAccountDetailEndpoint,
  createCreditCardStatementDetailEndpoint,
  createCreditCardStatementsEndpoint,
  createCreditCardSummariesEndpoint,
  createDeleteAccountEndpoint,
  createUpdateAccountEndpoint,
  parseAccountId,
} from './accounts-contract'

const account = {
  accountFinancialInstitutionKey: { displayName: 'Wonder Bank', logoUrl: 'https://example.test/logo.png' },
  accountKey: 12,
  accountName: 'Everyday',
  accountOwnerAppuserKey: { currencyKey: { code: 'EUR' } },
  appuserCurrencyBalance: 90.25,
  balance: 100,
  currencyKey: { code: 'USD' },
  isOwnedByViewer: true,
  isPrivate: false,
  refreshedAt: '2026-07-17T10:11:12.000Z',
  source: 'open_banking' as const,
}

describe('accounts contract', () => {
  it("asks for Home's credit cards, one member's when given, and reads an unpaid statement's status", () => {
    expect(createCreditCardSummariesEndpoint()).toMatchObject({ method: 'GET', path: '/v1/account/credit-cards' })
    expect(createCreditCardSummariesEndpoint('12').path).toBe('/v1/account/credit-cards?member=12')
    expect(createCreditCardSummariesEndpoint('shared').path).toBe('/v1/account/credit-cards?member=shared')
    const card = {
      accountKey: 7, accountName: null, currency: 'EUR', installments: { amount: 37.5, count: 2 },
      openStatement: { periodStart: '2026-02-26', periodEnd: '2026-03-25', dueDate: '2026-04-10', charges: 60, payments: 0, balance: 60 },
      unpaid: { balance: 70, dueDate: '2026-03-10', statementCount: 1, status: 'overdue' },
    }
    const { schema } = createCreditCardSummariesEndpoint()
    expect(schema.parse({ creditCards: [card] })).toEqual({ creditCards: [card] })
    expect(schema.safeParse({ creditCards: [{ ...card, unpaid: { ...card.unpaid, status: 'paid' } }] }).success).toBe(false)
  })

  it('builds statement history and selected-detail requests and verifies transaction fields', () => {
    expect(createCreditCardStatementsEndpoint(12)).toMatchObject({ method: 'GET', path: '/v1/account/12/statements' })
    expect(createCreditCardStatementsEndpoint(12, { from: '2026-01-01', to: '2026-03-31' }).path).toContain('?from=2026-01-01&to=2026-03-31')
    expect(createCreditCardStatementDetailEndpoint(12, '2026-03-31')).toMatchObject({ method: 'GET', path: '/v1/account/12/statements/2026-03-31' })
    expect(() => createCreditCardStatementsEndpoint(0)).toThrow(/account id/i)
    expect(() => createCreditCardStatementDetailEndpoint(12, '2026-2-1')).toThrow(/statement date/i)
    const statement = { periodStart: '2026-03-01', periodEnd: '2026-03-31', dueDate: '2026-04-10', charges: 42, payments: 0, balance: 42, availableCredit: 500, isCurrent: false, status: 'closed' }
    const detail = { statement: { ...statement, transactions: [{ amount: 42, description: 'Coffee', merchantName: 'Cafe', transactionDate: '2026-03-04', transactionKey: 31 }] } }
    expect(createCreditCardStatementDetailEndpoint(12, '2026-03-31').schema.parse(detail)).toEqual(detail)
    expect(createCreditCardStatementDetailEndpoint(12, '2026-03-31').schema.safeParse({ statement: { ...statement, transactions: [{ ...detail.statement.transactions[0], transactionKey: 'private' }] } }).success).toBe(false)
  })
  it('verifies statement calendar days including leap days', () => {
    const statement = { periodStart: '2024-02-01', periodEnd: '2024-02-29', dueDate: '2024-03-10', charges: 42, payments: 0, balance: 42, availableCredit: 500, isCurrent: false, status: 'closed' }
    const { schema } = createCreditCardStatementsEndpoint(12)
    expect(schema.safeParse({ statements: [statement] }).success).toBe(true)
    expect(schema.safeParse({ statements: [{ ...statement, dueDate: '2024-02-30' }] }).success).toBe(false)
    expect(() => createCreditCardStatementDetailEndpoint(12, '2026-02-29')).toThrow(/statement date/i)
  })

  it('pins the read endpoint, preserves server order, and accepts empty lists', () => {
    expect(accountsEndpoint).toMatchObject({ method: 'GET', path: '/v1/account' })
    expect(accountsResponseSchema.parse({ accounts: [{ ...account, accountKey: 2 }, account] }).accounts.map((row) => row.accountKey)).toEqual([2, 12])
    expect(accountsResponseSchema.parse({ accounts: [] })).toEqual({ accounts: [] })
  })

  it('reads how the balance was converted, an unknown status as unknown, and tolerates its absence', () => {
    expect(accountSummarySchema.parse({ ...account, appuserCurrencyBalance: null, fxStatus: 'missing', fxRateDate: null })).toMatchObject({ fxStatus: 'missing', fxRateDate: null })
    expect(accountSummarySchema.parse({ ...account, fxStatus: 'provisional', fxRateDate: '2026-01-15' })).toMatchObject({ fxStatus: 'provisional', fxRateDate: '2026-01-15' })
    expect(accountSummarySchema.parse({ ...account, fxStatus: 'guessed' }).fxStatus).toBeNull()
    expect(accountSummarySchema.parse(account)).not.toHaveProperty('fxStatus')
  })

  it('accepts explicit nulls, zero, and harmless additive fields', () => {
    const candidate = {
      accounts: [{
        ...account,
        accountFinancialInstitutionKey: null,
        accountName: null,
        appuserCurrencyBalance: null,
        balance: 0,
        refreshedAt: null,
        futureRowField: true,
      }],
      generatedAt: 'future',
    }
    expect(accountsResponseSchema.safeParse(candidate).success).toBe(true)
    expect(accountSummarySchema.safeParse({
      ...account,
      accountFinancialInstitutionKey: { displayName: null, logoUrl: null, future: true },
    }).success).toBe(true)
    const parsed = accountSummarySchema.parse(account)
    expect(parsed.accountFinancialInstitutionKey).toEqual({
      displayName: 'Wonder Bank',
      logoUrl: 'https://example.test/logo.png',
    })
  })

  it.each([
    ['missing accounts', {}],
    ['non-array accounts', { accounts: account }],
    ['missing account key', { ...account, accountKey: undefined }],
    ['zero account key', { ...account, accountKey: 0 }],
    ['fractional account key', { ...account, accountKey: 1.5 }],
    ['missing account name', { ...account, accountName: undefined }],
    ['missing institution', { ...account, accountFinancialInstitutionKey: undefined }],
    ['missing institution name', { ...account, accountFinancialInstitutionKey: { logoUrl: null } }],
    ['missing institution logo', { ...account, accountFinancialInstitutionKey: { displayName: null } }],
    ['long institution name', { ...account, accountFinancialInstitutionKey: { displayName: 'B'.repeat(256) } }],
    ['long account name', { ...account, accountName: 'A'.repeat(256) }],
    ['missing balance', { ...account, balance: undefined }],
    ['non-finite balance', { ...account, balance: Infinity }],
    ['missing converted balance', { ...account, appuserCurrencyBalance: undefined }],
    ['non-finite converted balance', { ...account, appuserCurrencyBalance: NaN }],
    ['missing original currency', { ...account, currencyKey: undefined }],
    ['lowercase original currency', { ...account, currencyKey: { code: 'usd' } }],
    ['long original currency', { ...account, currencyKey: { code: 'USDD' } }],
    ['missing owner', { ...account, accountOwnerAppuserKey: undefined }],
    ['missing primary currency', { ...account, accountOwnerAppuserKey: { currencyKey: {} } }],
    ['short primary currency', { ...account, accountOwnerAppuserKey: { currencyKey: { code: 'EU' } } }],
    ['missing refreshed date', { ...account, refreshedAt: undefined }],
    ['malformed refreshed date', { ...account, refreshedAt: '2026-07-17' }],
    ['missing source', { ...account, source: undefined }],
    ['missing isOwnedByViewer', { ...account, isOwnedByViewer: undefined }],
    ['non-boolean isOwnedByViewer', { ...account, isOwnedByViewer: 1 }],
    ['missing isPrivate', { ...account, isPrivate: undefined }],
    ['non-boolean isPrivate', { ...account, isPrivate: 'no' }],
  ])('rejects %s', (_label, candidate) => {
    const response = 'accounts' in candidate ? candidate : { accounts: [candidate] }
    expect(accountsResponseSchema.safeParse(response).success).toBe(false)
  })

  it('reads the caller\'s access to each account, and words an older server\'s silence from ownership', () => {
    const parsed = accountsResponseSchema.parse({ accounts: [
      { ...account, myAccess: 'owner' },
      { ...account, isOwnedByViewer: false, myAccess: 'write' },
      { ...account, isOwnedByViewer: false, myAccess: 'read' },
      // An older API sends no myAccess: the owner owns it, anyone else could always edit it.
      account,
      { ...account, isOwnedByViewer: false },
      // A value this build doesn't know falls back the same way (the server enforces writes anyway).
      { ...account, isOwnedByViewer: false, myAccess: 'admin' },
    ] })
    expect(parsed.accounts.map((row) => row.myAccess)).toEqual(['owner', 'write', 'read', 'owner', 'write', 'write'])
  })

  it('rejects a non-string myAccess', () => {
    expect(accountSummarySchema.safeParse({ ...account, myAccess: 1 }).success).toBe(false)
  })

  it('reads since when the bank no longer gives access to an account, and tolerates its absence or an unreadable date', () => {
    const parsed = accountsResponseSchema.parse({ accounts: [
      { ...account, bankUnavailableSince: '2026-12-01T06:00:00.000Z' },
      { ...account, bankUnavailableSince: null },
      { ...account, bankUnavailableSince: 'yesterday' },
      account,
    ] })
    expect(parsed.accounts.map((row) => row.bankUnavailableSince ?? null)).toEqual(['2026-12-01T06:00:00.000Z', null, null, null])
  })

  it('reads a source this build does not know as unknown instead of failing the list', () => {
    const parsed = accountsResponseSchema.parse({ accounts: [{ ...account, source: 'csv_import' }, account] })
    expect(parsed.accounts.map((row) => row.source)).toEqual(['unknown', 'open_banking'])
  })

  it('reads each account\'s CSV import format, an unknown one as unknown, and tolerates its absence', () => {
    const parsed = accountsResponseSchema.parse({ accounts: [
      { ...account, csvImportFormat: 'bank' },
      { ...account, csvImportFormat: 'generic' },
      { ...account, csvImportFormat: 'bank_v2' },
      account,
    ] })
    expect(parsed.accounts.map((row) => row.csvImportFormat)).toEqual(['bank', 'generic', 'unknown', undefined])
  })

  it('requires explicit permission to review a connection', () => {
    for (const value of [undefined, 'true', false, true]) {
      const detail = accountDetailResponseSchema.parse({ account, canReviewBankConnection: value })
      expect(detail.canReviewBankConnection === true).toBe(value === true)
    }
  })

  it('reuses the exact account summary schema for the detail response and preserves nulls and zero', () => {
    expect(accountDetailResponseSchema.shape.account).toBe(accountSummarySchema)
    expect(accountDetailResponseSchema.parse({
      account: {
        ...account,
        accountFinancialInstitutionKey: { displayName: null, logoUrl: null },
        accountName: null,
        appuserCurrencyBalance: 0,
        balance: 0,
        refreshedAt: null,
      },
    }).account).toMatchObject({ balance: 0, appuserCurrencyBalance: 0, accountName: null })
    expect(accountDetailResponseSchema.parse({ account: { ...account, source: 'other' } }).account.source).toBe('unknown')
    expect(accountDetailResponseSchema.safeParse({}).success).toBe(false)
  })

  it('reads an expected balance with its entries, and none from an older server or in a shape it does not know', () => {
    const expectedBalance = {
      appuserCurrencyBalance: null, balance: 80,
      entries: [{ amount: -20, description: null, merchantName: 'Corner Bistro', transactionDate: '2026-12-28T12:00:00.000Z', transactionKey: 9 }],
    }
    const read = (value: object) => accountDetailResponseSchema.parse({ account: { ...account, ...value } }).account.expectedBalance ?? null
    expect(read({ expectedBalance })).toEqual(expectedBalance)
    for (const value of [{}, { expectedBalance: null }, { expectedBalance: 80 }, { expectedBalance: { ...expectedBalance, balance: '80' } }, { expectedBalance: { ...expectedBalance, entries: [{}] } }]) {
      expect(read(value)).toBeNull()
    }
  })

  it('validates positive safe route ids before building the exact detail endpoint', () => {
    expect(parseAccountId('42')).toBe(42)
    expect(createAccountDetailEndpoint(42)).toMatchObject({ method: 'GET', path: expect.stringMatching(/^\/v1\/account\/42\?timezone=/) })
    for (const value of ['0', '-1', '1.2', 'abc', '', '9007199254740992', ['42'], undefined]) {
      expect(parseAccountId(value)).toBeNull()
    }
    expect(() => createAccountDetailEndpoint(0)).toThrow(/account id/i)
    expect(() => createAccountDetailEndpoint(Number.MAX_SAFE_INTEGER + 1)).toThrow(/account id/i)
  })

  it('builds the exact update and delete endpoints and validates positive safe ids', () => {
    expect(createUpdateAccountEndpoint(12)).toMatchObject({ method: 'PATCH', path: '/v1/account/12' })
    expect(createDeleteAccountEndpoint(12)).toMatchObject({ method: 'DELETE', path: '/v1/account/12' })
    expect(() => createUpdateAccountEndpoint(0)).toThrow(/account id/i)
    expect(() => createDeleteAccountEndpoint(0)).toThrow(/account id/i)
  })

  it('accepts a partial rename/privacy write and rejects out-of-range or unknown fields', () => {
    expect(accountUpdateWriteSchema.safeParse({ accountName: 'Everyday' }).success).toBe(true)
    expect(accountUpdateWriteSchema.safeParse({ isPrivate: true }).success).toBe(true)
    expect(accountUpdateWriteSchema.safeParse({}).success).toBe(true)
    expect(accountUpdateWriteSchema.safeParse({ accountName: '' }).success).toBe(false)
    expect(accountUpdateWriteSchema.safeParse({ accountName: '   ' }).success).toBe(false)
    expect(accountUpdateWriteSchema.parse({ accountName: '  Everyday  ' })).toEqual({ accountName: 'Everyday' })
    expect(accountUpdateWriteSchema.safeParse({ accountName: 'A'.repeat(101) }).success).toBe(false)
    expect(accountUpdateWriteSchema.safeParse({ isPrivate: 'yes' }).success).toBe(false)
    expect(accountUpdateWriteSchema.safeParse({ accountName: 'Everyday', unknownField: true }).success).toBe(false)
  })
})
