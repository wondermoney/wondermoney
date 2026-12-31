/** What `/v1/example/...` answers, trimmed. Every name is made up. */
const complete = { currencyCode: 'EUR', isComplete: true, unconvertedCurrencies: [], unconvertedTransactions: 0 }

const today = new Date()
const year = today.getFullYear()
const month = today.getMonth() + 1
const monthDay = (day: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

const category = (overrides: Record<string, unknown>) => ({
  child_category_name: null, parent_category_name: 'GROCERIES', category_amount: 120, category_budgeted_amount: 300, category_recurrency: null,
  category_icon: 'tag', category_text_color: '#111827', category_bg_color: '#fde68a', category_is_system_category: true, category_key: 7,
  parent_category_key: null, category_adjustment: 0, category_available: 180, category_rolled_over: 0, category_rollover_enabled: false, category_rollover_incomplete: false,
  ...overrides,
})

export const exampleBudgetsFixture = {
  budgets: [{
    accounts: [{ accountKey: 1, accountName: 'Example Bank Current Account' }], budgetKey: 1, categories: [category({})], completeness: complete, currencyCode: 'EUR',
    description: null, incomes: [], month, name: 'Household budget', period: { firstDay: monthDay(1), lastDay: monthDay(new Date(year, month, 0).getDate()) }, periodStartDay: 1,
    rolloverCarriesOverspend: true, rolloverComplete: true, visibility: 'household', year,
  }],
}

export const exampleAnswers: Record<string, unknown> = {
  '/v1/example/': { household: { name: 'Sofia Martins household' } },
  '/v1/example/net-worth': {
    assets: { accounts: 5000, manualAssets: 0, portfolios: 1000 }, currencyCode: 'EUR', isComplete: true, liabilities: { loans: 500 },
    rows: [
      { balance: 5000, id: 1, name: 'Example Bank Current Account', type: 'accounts' },
      { balance: 1000, id: 3, name: 'US growth portfolio', supportedCurrency: true, type: 'portfolios' },
      { balance: 500, id: 4, name: 'Family car loan', supportedCurrency: true, type: 'loans' },
    ],
    totalNetWorth: 5500, unsupportedCurrencies: { loans: 0, portfolios: 0 },
  },
  '/v1/example/reports/net-worth-history': {
    currencyCode: 'EUR',
    data: [{ date: `${year - 1}-01-01T00:00:00.000Z`, isComplete: true, netWorth: 5000, breakdown: { assets: 5500, liabilities: 500 }, unknownTotals: [] }],
  },
  '/v1/example/account/transaction': {
    completeness: complete, hasMore: false, limit: 50, moneyIn: 2000, moneyOut: 0, nextCursor: null, total: 1, totalAmount: 2000,
    transactions: [{
      transactionKey: 206, transactionDate: `${monthDay(1)}T00:00:00.000Z`, transactionTypeKey: { name: 'DEPOSIT' },
      accountKey: { accountKey: 1, accountName: 'Example Bank Current Account', accountFinancialInstitutionKey: { logoUrl: null }, currencyKey: { code: 'EUR' } },
      description: 'Acme Consulting', descriptionDirty: 'Acme Consulting', notes: null, settlementAmount: 2000, editedSettlementAmount: null, uneditedSettlementAmount: null,
      settlementCurrencyKey: { code: 'EUR' }, appuserSettlementAmount: 2000, appuserCurrencyKey: { code: 'EUR' }, balance: 5000, appuserCurrencyBalance: 5000,
      transactionMerchantKey: null, hidden: false, reviewed: true, categorizationConfidence: null, categorizationReason: null, appuserTransactionCategories: [],
      attribution: null, bankMatchable: false, bankSynced: false, dateEditable: false, splits: [], tags: [], transferDestination: null, fxRateDate: null, fxStatus: 'exact',
      attachmentCount: 0, matchSuggestion: null, reimbursements: [], installment: null, recurringSeries: null,
    }],
  },
  '/v1/example/budget/full': exampleBudgetsFixture,
  '/v1/example/portfolio/dashboard': {
    portfolios: [{ currency: 'EUR', excluded: false, gainPercent: 10, isComplete: true, name: 'US growth portfolio', portfolioKey: 3, value: 1000, weight: 100 }],
    summary: {
      assetCount: 1, completeness: complete, isComplete: true, realizedCompleteness: complete, unrealizedCompleteness: complete, currency: 'EUR', lastUpdated: `${monthDay(1)}T10:00:00.000Z`,
      periodLabel: 'YTD', periodReturn: 5, periodReturns: { missingSnapshotDates: [], moneyWeighted: 5, moneyWeightedAnnualized: false, timeWeighted: 5 }, portfolioCount: 1,
      realizedGains: 0, totalGainLoss: 100, totalGainLossPercent: 11, totalValue: 1000, unrealizedGains: 100,
    },
  },
  '/v1/example/portfolio/holdings': {
    holdings: [{
      averageBuyPrice: 100, financialAssetCurrencyCode: 'EUR', financialAssetEsgScore: null, financialAssetKey: 11, financialAssetLogoUrl: null, financialAssetName: 'Example Industries',
      financialAssetSymbol: 'EXMP', financialAssetType: 'Stock', quantity: 9, allocation: 100, currency: 'EUR', currentPrice: 111.11, currentPriceInAssetCurrency: 111.11, currentValue: 1000,
      unrealizedGains: 100, unrealizedGainsPercentage: 11, realizedGains: 0, averageUnitCost: 100, completeness: complete, gainsCompleteness: complete, realizedCompleteness: complete,
    }],
  },
}
