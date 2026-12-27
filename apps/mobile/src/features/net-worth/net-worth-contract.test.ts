import { netWorthDtoSchema, netWorthEndpoint } from './net-worth-contract'

const fixture = {
  currencyCode: 'EUR',
  totalNetWorth: 1250.5,
  assets: { accounts: 1000, portfolios: 500.5 },
  liabilities: { loans: 250 },
  rows: [
    { type: 'accounts', name: 'Current account', balance: 1000 },
    { type: 'portfolios', name: 'Long-term portfolio', balance: 500.5 },
    { type: 'loans', name: 'Card', balance: -250 },
  ],
  unsupportedCurrencies: { loans: 1, portfolios: 0 },
}

describe('net-worth contract', () => {
  it('pins the current API fixture and endpoint', () => {
    expect(netWorthEndpoint).toMatchObject({ method: 'GET', path: '/v1/net-worth' })
    expect(netWorthDtoSchema.parse(fixture)).toEqual(fixture)
  })

  it('reads the unconverted accounts and the currencies left out, tolerating older APIs and bad values', () => {
    expect(netWorthDtoSchema.parse({ ...fixture, unsupportedCurrencies: { accounts: 2, loans: 0, portfolios: 0 }, unconvertedCurrencies: ['JPY', 'THB'] })).toMatchObject({ unsupportedCurrencies: { accounts: 2 }, unconvertedCurrencies: ['JPY', 'THB'] })
    expect(netWorthDtoSchema.parse({ ...fixture, unconvertedCurrencies: 'JPY' }).unconvertedCurrencies).toBeUndefined()
  })

  it.each(['EUR', 'USD', 'JPY'])('accepts ISO-shaped currency code %s', (currencyCode) => {
    expect(netWorthDtoSchema.safeParse({ ...fixture, currencyCode }).success).toBe(true)
  })

  it.each([
    'eur',
    'EuR',
    'EU',
    'EURO',
    'U$D',
    ' USD',
    'USD ',
    'US\n',
  ])('rejects unsafe currency code %p', (currencyCode) => {
    expect(netWorthDtoSchema.safeParse({ ...fixture, currencyCode }).success).toBe(false)
  })

  it('reads whether to ask "Is this the same money?", as no when absent or malformed', () => {
    expect(netWorthDtoSchema.parse({ ...fixture, suggestPortfolioLink: true }).suggestPortfolioLink).toBe(true)
    expect(netWorthDtoSchema.parse({ ...fixture, suggestPortfolioLink: false }).suggestPortfolioLink).toBe(false)
    expect(netWorthDtoSchema.parse(fixture).suggestPortfolioLink).toBeUndefined()
    expect(netWorthDtoSchema.parse({ ...fixture, suggestPortfolioLink: 'yes' }).suggestPortfolioLink).toBeUndefined()
  })

  it('reads a row saved without a name as unnamed, rather than failing the whole summary', () => {
    const rows = [
      { type: 'accounts', id: 7, name: '', balance: 100 },
      { type: 'accounts', id: 8, name: '   ', balance: 50 },
      { type: 'accounts', id: 9, name: 'Savings', balance: 25 },
    ]
    const parsed = netWorthDtoSchema.parse({ ...fixture, rows })
    expect(parsed.rows.map((row) => [row.id, row.name, row.balance])).toEqual([[7, '', 100], [8, '', 50], [9, 'Savings', 25]])
  })

  it('keeps the account a portfolio row is already counted in', () => {
    const rows = [{ type: 'portfolios', id: 7, name: 'Shares', balance: 8000, countedInAccountId: 5 }]
    expect(netWorthDtoSchema.parse({ ...fixture, rows }).rows).toEqual(rows)
  })

  it("keeps a member's share of a split account, and drops a malformed one", () => {
    const rows = [{ type: 'accounts', id: 7, name: 'House fund', balance: 600, sharePercent: 60 }]
    expect(netWorthDtoSchema.parse({ ...fixture, rows }).rows).toEqual(rows)
    expect(netWorthDtoSchema.parse({ ...fixture, rows: [{ ...rows[0], sharePercent: 'sixty' }] }).rows[0]?.sharePercent).toBeUndefined()
  })

  it('accepts zeros and empty rows', () => {
    expect(netWorthDtoSchema.safeParse({
      ...fixture,
      totalNetWorth: 0,
      assets: { accounts: 0, portfolios: 0 },
      liabilities: { loans: 0 },
      rows: [],
      unsupportedCurrencies: { loans: 0, portfolios: 0 },
    }).success).toBe(true)
  })

  it('permits harmless additive fields', () => {
    expect(netWorthDtoSchema.safeParse({
      ...fixture,
      generatedAt: 'future',
      assets: { ...fixture.assets, futureCategory: 10 },
      rows: [{ ...fixture.rows[0], icon: 'future' }],
    }).success).toBe(true)
  })

  it.each([
    ['missing currency', { ...fixture, currencyCode: undefined }],
    ['null total', { ...fixture, totalNetWorth: null }],
    ['non-finite total', { ...fixture, totalNetWorth: Number.POSITIVE_INFINITY }],
    ['missing account total', { ...fixture, assets: { portfolios: 1 } }],
    ['wrong liability', { ...fixture, liabilities: { loans: '2' } }],
    ['oversized row name', { ...fixture, rows: [{ type: 'accounts', name: 'x'.repeat(256), balance: 1 }] }],
    ['non-finite row', { ...fixture, rows: [{ type: 'accounts', name: 'Cash', balance: NaN }] }],
    ['non-string row type', { ...fixture, rows: [{ type: 1, name: 'Cash', balance: 1 }] }],
    ['negative counter', { ...fixture, unsupportedCurrencies: { loans: -1, portfolios: 0 } }],
    ['fraction counter', { ...fixture, unsupportedCurrencies: { loans: 0, portfolios: 0.5 } }],
  ])('rejects %s', (_case, candidate) => {
    expect(netWorthDtoSchema.safeParse(candidate).success).toBe(false)
  })

  it('drops a breakdown row of a type this build does not know and strips added fields', () => {
    const parsed = netWorthDtoSchema.parse({
      ...fixture,
      rows: [...fixture.rows, { type: 'properties', name: 'Flat', balance: 200_000, valuationDate: '2026-01-01' }],
      assets: { ...fixture.assets, properties: 200_000 },
      generatedAt: 'now',
    })
    expect(parsed).toEqual(fixture)
  })

  it('reads manually valued assets as their own rows and totals, still optional for older APIs', () => {
    const withAssets = {
      ...fixture,
      assets: { ...fixture.assets, manualAssets: 250_000 },
      rows: [...fixture.rows, { type: 'manualAssets', id: 3, name: 'Family home', balance: 250_000 }],
      unsupportedCurrencies: { ...fixture.unsupportedCurrencies, manualAssets: 1 },
    }
    expect(netWorthDtoSchema.parse(withAssets)).toEqual(withAssets)
    expect(netWorthDtoSchema.parse(fixture).assets.manualAssets).toBeUndefined()
  })

  it('does not assert arithmetic consistency', () => {
    expect(netWorthDtoSchema.safeParse({ ...fixture, totalNetWorth: -999 }).success).toBe(true)
  })
})

it('preserves the valuation flag on an unpriced portfolio', () => {
  const rows = [{ type: 'portfolios', name: 'Shares', balance: 0, supportedCurrency: false }]
  expect(netWorthDtoSchema.parse({ ...fixture, rows }).rows).toEqual(rows)
})
