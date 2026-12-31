const day = 86400000
const date = (at) => new Date(at).toISOString().slice(0, 10)

// `misses` is how many times the stand-in fails before it answers for the company. Nothing is
// found at first, then two of the three, then all of them. `inDays` counts from the day asked.
const catalog = [
  { code: 'EXWA', name: 'Example Water', quantity: 40, cost: 21, price: 24.5, misses: 1, inDays: 12, value: 0.18 },
  { code: 'EXGL', name: 'Example Glass', quantity: 15, cost: 52, price: 49, misses: 2, inDays: 26, value: 0.45 },
  { code: 'EXRL', name: 'Example Rail', quantity: 25, cost: 30, price: 33.2, misses: 1, inDays: 47, value: 0.3 },
]
const members = 3

/**
 * The invented companies one member holds. The API keeps a found dividend for twelve hours and
 * shares it with everyone who holds the company. Desktop, phone and a device therefore hold
 * different ones, so none of them starts with what another has already found.
 */
export function companies(member) {
  return catalog.map(({ code, ...company }) => ({ symbol: code + member, ...company }))
}

/**
 * A stand-in for EODHD that knows one thing: the upcoming dividends of the companies above, for the
 * range Coming up asks for. It refuses quotes, prices, searches, splits and past dividends, so no
 * other page shows market data. A miss is the answer for a used-up daily quota, which the client
 * reports at once. It would repeat a 429 or a 5xx itself and use up the next answer.
 */
export function dividendProvider(now = () => new Date()) {
  const known = new Map()
  for (let member = 1; member <= members; member++)
    for (const company of companies(member)) known.set(company.symbol, company)
  const asked = new Map()
  return ({ pathname, searchParams }) => {
    const symbol = /^\/api\/div\/(\w+)$/.exec(pathname)?.[1]
    const company = known.get(symbol)
    const from = searchParams.get('from')
    const upcoming = from >= date(now() - day) && searchParams.get('to') > date(now())
    if (!company || !from || !upcoming) return Response.json('Not part of this QA fixture', { status: 403 })
    const visits = asked.get(symbol) ?? 0
    asked.set(symbol, visits + 1)
    if (visits < company.misses) return Response.json('Daily limit reached', { status: 402 })
    const on = (days) => date(Date.parse(from) + days * day)
    const { inDays, value } = company
    return Response.json([
      {
        date: on(inDays),
        declarationDate: on(inDays - 40),
        recordDate: on(inDays + 1),
        paymentDate: on(inDays + 14),
        period: 'Quarterly',
        value,
        unadjustedValue: value,
        currency: 'EUR',
      },
    ])
  }
}

// The key only turns the feature on. The preload answers in the API's own process and must come
// with it: on its own, the key would let the API call the real provider. Yahoo stays off.
export function dividendEnvironment() {
  return {
    EODHD_API_KEY: 'qa-stand-in',
    MARKET_DATA_PROVIDERS: 'eodhd',
    NODE_OPTIONS: '--import=' + new URL('./dividends-preload.mjs', import.meta.url).href,
  }
}

// Records the purchases as the app does. The follow-up work it skips would ask for prices, so
// yesterday's are stored here instead.
export async function addDividendHoldings(em, user, tenant) {
  process.send('buying the invented companies')
  const { FinancialAsset } = await import('../../../apps/api/src/database/entity/FinancialAsset.ts')
  const { FinancialAssetPrice } = await import('../../../apps/api/src/database/entity/FinancialAssetPrice.ts')
  const { FinancialAssetType } = await import('../../../apps/api/src/database/entity/FinancialAssetType.ts')
  const { FinancialTransactionType } =
    await import('../../../apps/api/src/database/entity/FinancialTransactionType.ts')
  const { Portfolio } = await import('../../../apps/api/src/database/entity/Portfolio.ts')
  const { default: trades } =
    await import('../../../apps/api/src/services/portfolio/portfolio-transaction.service.ts')
  let member = 1
  while (await em.count(FinancialAsset, { symbol: companies(member)[0].symbol })) member++
  if (member > members) throw Error('Expected at most three members with dividends')

  const currency = user.currencyKey
  const stock = await em.findOneOrFail(FinancialAssetType, { name: 'Stock' })
  const buy = await em.findOneOrFail(FinancialTransactionType, { name: 'BUY' })
  const portfolio = em.create(Portfolio, {
    name: 'Dividend shares',
    currencyKey: currency,
    portfolioOwnerAppuserKey: user,
    tenantKey: tenant,
  })
  const now = Date.now()
  const assets = companies(member).map((company) => {
    const { symbol, name, price } = company
    const asset = em.create(FinancialAsset, { symbol, name, financialAssetTypeKey: stock, currencyKey: currency })
    em.create(FinancialAssetPrice, { date: new Date(now - day), financialAssetKey: asset, price, volume: 0 })
    return { ...company, asset }
  })
  await em.flush()
  for (const { symbol, asset, quantity, cost } of assets)
    await trades.createPortfolioTransaction(
      user,
      {
        assetSymbol: symbol,
        financialAsset: asset,
        financialTransactionTypeId: buy.financialTransactionTypeKey,
        portfolioId: portfolio.portfolioKey,
        quantity,
        unitPrice: cost,
        feeAmount: 0,
        settlementCurrencyId: currency.currencyKey,
        tenantId: tenant.tenantKey,
        transactionDate: new Date(now - 200 * day),
        skipMaintenance: true,
        skipStockSplitSync: true,
      },
      em,
    )
}

// Never read the calendar here. That would use up the failed lookup the capture starts with.
export async function verifyDividends(read) {
  const { features } = await read('/v1/instance')
  if (features?.marketDataProviders?.join() !== 'eodhd')
    throw Error('Expected the local stand-in as the only market data provider')
  const { holdings } = await read('/v1/portfolio/holdings')
  if (
    holdings?.length !== catalog.length ||
    !holdings.every(({ financialAssetSymbol, currentValue }) =>
      catalog.some(({ code }) => financialAssetSymbol.startsWith(code) && currentValue > 0),
    )
  )
    throw Error('Expected three holdings with a value')
}
