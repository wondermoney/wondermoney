/**
 * Two invented companies, bought and since sold in full from the reviewer's long-term portfolio:
 * one in two sales in different years for a gain, one for a loss. They close long before the
 * sample prices start, so the portfolio's value and holdings stay those of the `owner` fixture.
 * Its annual yield, Sharpe ratio and realized gains count these trades, so they differ.
 */
export function salesPlan(now) {
  const day = (years, month, date) => new Date(Date.UTC(now.getUTCFullYear() - years, month - 1, date, 12))
  const trade = (symbol, type, date, quantity, unitPrice) => ({ symbol, type, date, quantity, unitPrice, fee: 1 })
  return {
    portfolio: 'Long-term investments',
    assets: [
      { symbol: 'EXEN', name: 'Example Energy' },
      { symbol: 'EXFD', name: 'Example Foods' },
    ],
    trades: [
      trade('EXEN', 'BUY', day(5, 3, 10), 10, 40),
      trade('EXFD', 'BUY', day(5, 4, 8), 5, 30),
      trade('EXEN', 'SELL', day(4, 6, 12), 4, 46.5),
      trade('EXFD', 'SELL', day(3, 2, 18), 5, 25.5),
      trade('EXEN', 'SELL', day(3, 9, 22), 6, 52),
    ],
  }
}

// Records the trades as the app does, so each is signed, converted and checked by the API. The
// follow-up work it skips would ask for prices, which these companies have none of.
export async function addSales(em, ownerEmail) {
  process.send('recording the closed positions')
  const { Appuser } = await import('../../../apps/api/src/database/entity/Appuser.ts')
  const { FinancialAsset } = await import('../../../apps/api/src/database/entity/FinancialAsset.ts')
  const { FinancialAssetType } = await import('../../../apps/api/src/database/entity/FinancialAssetType.ts')
  const { FinancialTransactionType } =
    await import('../../../apps/api/src/database/entity/FinancialTransactionType.ts')
  const { Portfolio } = await import('../../../apps/api/src/database/entity/Portfolio.ts')
  const { default: trades } =
    await import('../../../apps/api/src/services/portfolio/portfolio-transaction.service.ts')
  const plan = salesPlan(new Date())
  await em.transactional(async (tx) => {
    const owner = await tx.findOneOrFail(Appuser, { emailAddress: ownerEmail })
    const portfolio = await tx.findOneOrFail(Portfolio, {
      name: plan.portfolio,
      portfolioOwnerAppuserKey: owner,
      deletedAt: null,
    })
    const stock = await tx.findOneOrFail(FinancialAssetType, { name: 'Stock' })
    const assets = new Map()
    for (const { symbol, name } of plan.assets) {
      const asset = { symbol, name, financialAssetTypeKey: stock, currencyKey: portfolio.currencyKey }
      assets.set(symbol, tx.create(FinancialAsset, { ...asset, isActivelyTrading: false }))
    }
    await tx.flush()
    for (const { symbol, type, date, quantity, unitPrice, fee } of plan.trades) {
      const { financialTransactionTypeKey } = await tx.findOneOrFail(FinancialTransactionType, { name: type })
      await trades.createPortfolioTransaction(
        owner,
        {
          assetSymbol: symbol,
          financialAsset: assets.get(symbol),
          financialTransactionTypeId: financialTransactionTypeKey,
          portfolioId: portfolio.portfolioKey,
          quantity,
          unitPrice,
          feeAmount: fee,
          settlementCurrencyId: portfolio.currencyKey.currencyKey,
          tenantId: portfolio.tenantKey.tenantKey,
          transactionDate: date,
          skipMaintenance: true,
          skipStockSplitSync: true,
        },
        tx,
      )
    }
  })
}

// The same report Realized gains and Closed positions read, for the portfolio the flows open.
export async function verifySales(read) {
  const { closedPositions, completeness, totals } = await read('/v1/portfolio/realized-gains?portfolioId=7')
  if (
    completeness?.isComplete !== true ||
    totals?.sales !== 3 ||
    totals.realizedGain !== 70.5 ||
    closedPositions?.map((position) => position.symbol + ' ' + position.realizedGain).join() !==
      'EXEN 95,EXFD -24.5'
  )
    throw Error('Expected three sales and two closed positions in portfolio 7')
}
