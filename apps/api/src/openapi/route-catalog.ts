/* eslint perfectionist/sort-interfaces: off, perfectionist/sort-named-imports: off, perfectionist/sort-objects: off */
import { z } from 'zod';

import { RULE_SUGGESTION_POLICY } from '@service/rules/rule-suggestion-pattern';
import {
  createOfflineAccountRequestSchema,
  createTransactionRequestSchema,
  getAccountBalanceSeriesRequestSchema,
  getAccountMetricsRequestSchema,
  getAccountRequestSchema,
  getAccountOwnershipRequestSchema,
  getAccountSharesRequestSchema,
  getAccountsCashflowRequestSchema,
  getAccountsForecastRequestSchema,
  getAccountsMetricsRequestSchema,
  getAccountsRequestSchema,
  getAccountTransactionsRequestSchema,
  getBalanceSeriesRequestSchema,
  getCategorySpendingRequestSchema,
  getCreditCardStatementDetailRequestSchema,
  getCreditCardSummariesRequestSchema,
  getCreditCardStatementsRequestSchema,
  getRecentTransactionsRequestSchema,
  getTransactionHistoryRequestSchema,
  transferPreviewRequestSchema,
  getTransactionMerchantsRequestSchema,
  getTransactionsRequestSchema,
  updateAccountRequestSchema,
  updateTransactionRequestSchema,
  updateTransactionsRequestSchema,
} from '@validators/account';
import { assistantAuditLogQuerySchema, assistantProposalListQuerySchema } from '@validators/assistant';
import { listAttachmentsRequestSchema } from '@validators/attachment';
import {
  addBudgetCategoryRequestSchema,
  addBudgetIncomesRequestSchema,
  createBudgetRequestSchema,
  getBudgetForecastRequestSchema,
  getBudgetRequestSchema,
  getBudgetsFullRequestSchema,
  getBudgetSuggestionsRequestSchema,
  getBudgetTemplateByYearAndMonthRequestSchema,
  getBudgetTemplateByYearRequestSchema,
  getBudgetTemplateByYearUntilMonthRequestSchema,
  updateBudgetAccountsRequestSchema,
  updateBudgetCategoryAmountRequestSchema,
  updateBudgetIncomeRequestSchema,
  updateBudgetRequestSchema,
  updateBudgetTemplateRequestSchema,
} from '@validators/budget';
import { createCategoryRequestSchema, updateCategoryRequestSchema } from '@validators/category';
import { expenseGroupRequestSchema, groupExpenseRequestSchema, settlementSuggestionsRequestSchema } from '@validators/expense-group';
import {
  getCompanyInfoRequestSchema,
  getEarningsRequestSchema,
  getFinancialsRequestSchema,
  getFundamentalsRequestSchema,
  getHistoricalDividendRequestSchema,
  getHistoricalPriceRequestSchema,
  getNewsRequestSchema,
  getQuoteRequestSchema,
  knownTickerRequestSchema,
  searchTickerRequestSchema,
} from '@validators/financial-markets';
import {
  assignGoalMoneyRequestSchema,
  availableToAssignRequestSchema,
  createGoalRequestSchema,
  fundGoalTransactionRequestSchema,
  goalAccountLinkRequestSchema,
  goalActivityQueryRequestSchema,
  goalLeftToPayRequestSchema,
  goalParamsRequestSchema,
  listGoalsRequestSchema,
  moveGoalMoneyOutRequestSchema,
  updateGoalRequestSchema,
} from '@validators/goal';
import { getInstallmentPlanRequestSchema, listInstallmentCommitmentsRequestSchema, listInstallmentPlansRequestSchema, listInstallmentSuggestionsRequestSchema } from '@validators/installment-plan';
import { loanAdjustmentListSchema, loanProjectionSchema, loanRatePeriodsSchema, loanRequestSchema, loanViewerSchema, repaymentCandidatesSchema } from '@validators/loan';
import { manualAssetParamsSchema, manualAssetRequestSchema, manualAssetViewerSchema } from '@validators/manual-asset';
import { getTransactionMerchantLogoRequestSchema } from '@validators/merchant';
import { netWorthHistoryQuerySchema, netWorthQuerySchema } from '@validators/net-worth';
import {
  getAggregateAllocationRequestSchema,
  getAggregateDashboardRequestSchema,
  getAggregateHoldingsRequestSchema,
  getAggregatePerformanceRequestSchema,
  getAggregatePortfolioReadRequestSchema,
  getAggregateTopMoversRequestSchema,
  getAssetPriceHistoryRequestSchema,
  getAssetPriceOverrideRequestSchema,
  getHoldingMarketDataRequestSchema,
  getHoldingTotalsRequestSchema,
  getCertificateRedemptionEstimateRequestSchema,
  getPortfolioAllocationRequestSchema,
  getPortfolioDashboardRequestSchema,
  getPortfolioHistoryStatusRequestSchema,
  getPortfolioHoldingLotsRequestSchema,
  getPortfolioHoldingsRequestSchema,
  getPortfolioImportSessionPreviewRequestSchema,
  getPortfolioPerformanceRequestSchema,
  getPortfolioRequestSchema,
  getPortfoliosMetricsRequestSchema,
  getPortfoliosTransactionRequestSchema,
  getPortfolioTopMoversRequestSchema,
  getPortfolioTransactionRequestSchema,
  getRealizedGainsRequestSchema,
} from '@validators/portfolio';
import { recurringListSchema, recurringOccurrencesQuerySchema } from '@validators/recurring';
import { monthComparisonQuerySchema, netWorthHistoryReportQuerySchema, reportsQuerySchema, spendingVsNormalQuerySchema } from '@validators/reports';
import { listRulePresetsRequestSchema, rulePresetParamsRequestSchema } from '@validators/rule-preset';
import { setTransactionTagsRequestSchema } from '@validators/tag';
import { getTransactionImportSchema } from '@validators/transaction-import';
import { matchCandidatesRequestSchema } from '@validators/transaction-match';
import { getReimbursementSuggestionsRequestSchema, getTransactionReimbursementsRequestSchema, linkReimbursementRequestSchema } from '@validators/transaction-reimbursement';
import { setTransactionSplitsRequestSchema } from '@validators/transaction-split';

import {
  accountListSchema,
  accountSchema,
  accountOwnershipSchema,
  accountSharesSchema,
  accountTypeSchema,
  allocationSchema,
  assistantAuditEventSchema,
  assistantConsentSchema,
  assistantProposalSchema,
  attachmentSchema,
  balanceSeriesSchema,
  budgetCreatedSchema,
  budgetCurrentMonthSchema,
  budgetAccountSchema,
  budgetForecastSchema,
  budgetIncomeSchema,
  budgetListItemSchema,
  budgetMonthResponseSchema,
  budgetSchema,
  budgetSuggestionListSchema,
  budgetYearResponseSchema,
  cashflowSchema,
  categorySpendingSchema,
  categoryWithChildrenSchema,
  configSchema,
  creditCardStatementDetailSchema,
  creditCardStatementSchema,
  creditCardSummarySchema,
  csvFileSchema,
  imageFileSchema,
  currencyRatesSchema,
  currencySchema,
  dividendIncomeSchema,
  holdingTotalsSchema,
  financialInstitutionSchema,
  forecastSchema,
  debtStrategySchema,
  goalAccountLinkSchema,
  goalActivitySchema,
  goalDetailSchema,
  goalFundingSchema,
  goalSchema,
  goalWithSummarySchema,
  loanRepaymentCandidateSchema,
  recentTransactionSchema,
  savedCategorySchema,
  splitTransactionSchema,
  updatedTransactionSchema,
  assetPriceHistorySchema,
  assetPriceOnDaySchema,
  holdingLotsSchema,
  holdingSchema,
  importPreviewSchema,
  importSessionResponseSchema,
  installmentCommitmentSchema,
  installmentPlanDetailSchema,
  installmentPlanSchema,
  installmentSuggestionSchema,
  itemResponse,
  listResponse,
  loanAdjustmentSchema,
  loanRatePeriodSchema,
  loanRepaymentSchema,
  loanScheduleSchema,
  loanSchema,
  loanProjectionSchema as loanProjectionResponseSchema,
  loanOverviewSchema,
  manualAssetDetailSchema,
  manualAssetListSchema,
  marketSchemas,
  accountMetricsSchema,
  metricsSchema,
  netWorthHistorySchema,
  netWorthSchema,
  operationSchema,
  operationStartedSchema,
  performanceSchema,
  portfolioCalendarSchema,
  portfolioDashboardSchema,
  portfolioHistoryStatusSchema,
  portfolioListItemSchema,
  portfolioSchema,
  portfoliosDashboardSchema,
  portfolioTransactionPageSchema,
  realizedGainsSchema,
  recurringInstallmentSchema,
  recurringOccurrenceSchema,
  recurringSeriesSchema,
  recurringSummarySchema,
  expenseGroupSchema,
  groupBalancesSchema,
  groupExpenseSchema,
  groupSettlementSchema,
  reimbursementLinkSchema,
  reimbursementSuggestionSchema,
  reportSchema,
  cashflowReportSchema,
  monthComparisonReportSchema,
  netWorthHistoryReportSchema,
  portfolioPerformanceReportSchema,
  sankeyReportSchema,
  spendingByCategoryReportSchema,
  spendingVsNormalReportSchema,
  ruleExportSchema,
  rulePresetRuleSchema,
  ruleSchema,
  ruleSuggestionSchema,
  settlementSuggestionSchema,
  tagSchema,
  topMoversSchema,
  transactionHistoryEntrySchema,
  transactionMerchantSchema,
  transactionPageSchema,
  matchCandidatesSchema,
  transactionReimbursementsSchema,
  transactionReviewSummarySchema,
  transferPreviewSchema,
  valuationSchema,
} from './response-schemas';

/**
 * The public operation catalog: one entry for every route a personal API token can call.
 *
 * Keys are `METHOD /full/path` in Express form (`:param`). The generator walks the mounted
 * routers, filters them through `api-token-policy.ts`, and refuses to emit a spec when an
 * allowed route has no entry here or an entry matches no route. That is what keeps the
 * committed spec honest: adding a route to the allowlist fails generation until it is
 * documented, and removing one fails until its entry is deleted.
 *
 * `request` is the validator envelope the controller parses (`{ body, params, query }`), so
 * the published parameters and body are the ones the server actually accepts. `response`
 * describes the success body; omit it together with `noContent: true` for a handler that
 * answers with an empty 200/204. A handler that answers the same status with that body in one
 * case and with none otherwise keeps `response` and says when in `bodyOnlyWhen`.
 */
export interface OperationDefinition {
  description?: string;
  request?: z.ZodTypeAny;
  response?: z.ZodTypeAny;
  summary: string;
  tag: string;
  /** Response media type. Defaults to `application/json`. */
  contentType?: string;
  /** Success status. Defaults to 200. */
  status?: number;
  /** Additional successful statuses with no response body. */
  noContentStatuses?: number[];
  /** The success response has no body. */
  noContent?: boolean;
  /**
   * The success response carries `response` only in this case, worded to follow "only", and
   * has no body otherwise.
   */
  bodyOnlyWhen?: string;
}

const transactionTypeSchema = z.object({ name: z.string(), transactionTypeKey: z.number().int() }).openapi('TransactionType');
const portfolioTransactionTypeSchema = z.object({ financialTransactionTypeKey: z.number().int(), name: z.string() }).passthrough().openapi('PortfolioTransactionType');
const brokerSchema = z.object({ displayName: z.string(), financialBrokerKey: z.number().int(), name: z.string() }).passthrough().openapi('Broker');
const rulePresetSummarySchema = z
  .object({
    code: z.string().describe('The preset code, such as pt-PT.'),
    countries: z.array(z.string()).describe('Countries (ISO 3166-1 alpha-2) whose merchants the preset knows.'),
    installed: z.boolean().describe('Whether the household already has every rule in the preset.'),
    installedCount: z.number().int().describe('Preset rules the household already has a rule of the same name for.'),
    language: z.string(),
    revision: z.number().int(),
    ruleCount: z.number().int(),
  })
  .openapi('RulePresetSummary');
const rulePresetListSchema = z
  .object({
    presets: z.array(rulePresetSummarySchema),
    suggested: z.string().nullable().describe('The preset matching the person\'s language and country, if any.'),
  })
  .openapi('RulePresetList');
const rulePresetPreviewSchema = z
  .object({
    preset: rulePresetSummarySchema,
    rules: z
      .array(rulePresetRuleSchema)
      .describe('Every rule in the preset, in the rules export format, with what installing would do with it.'),
  })
  .openapi('RulePresetPreview');
const watchlistSchema = z
  .object({
    items: z.array(z.object({ logoUrl: z.string().nullable(), symbol: z.string() })),
    symbols: z.array(z.string()),
  })
  .passthrough()
  .openapi('Watchlist');

const jsonRpcRequestSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const jsonRpcResponseSchema = z.union([
  z.object({
    id: z.union([z.string(), z.number(), z.null()]),
    jsonrpc: z.literal('2.0'),
    result: z.record(z.string(), z.unknown()),
  }),
  z.object({
    error: z.object({ code: z.number().int(), data: z.unknown().optional(), message: z.string() }),
    id: z.union([z.string(), z.number(), z.null()]),
    jsonrpc: z.literal('2.0'),
  }),
]);

export const OPERATIONS: Record<string, OperationDefinition> = {
  'POST /v1/mcp': {
    tag: 'MCP',
    summary: 'Send a stateless MCP JSON-RPC request',
    description: 'Uses JSON-RPC over the MCP Streamable HTTP transport. Notifications may return HTTP 202 with no body. `mcp:read` exposes the read-only tools; `mcp:propose` exposes the `propose_*` tools, which draft a change the person applies or dismisses in the app. Without `mcp:read`, a `propose_*` tool answers with the proposal id, status, a generic summary and the expiry, with no preview of the transactions. No tool can apply a change. With `MCP_OAUTH_ENABLED` on, an OAuth access token carrying `mcp:read` is accepted too (the read tools only), and a 401 carries `WWW-Authenticate` with the protected resource metadata URL.',
    noContentStatuses: [202],
    request: z.object({ body: jsonRpcRequestSchema }),
    response: jsonRpcResponseSchema,
  },
  // ---------------------------------------------------------------------------
  // Accounts
  // ---------------------------------------------------------------------------
  'GET /v1/account': {
    tag: 'Accounts',
    summary: 'List accounts',
    description: 'The accounts the caller can see, with `totalBalance` summed in the caller’s currency (`currencyCode`) using the same rate source as `GET /v1/account/balance-series` and `completeness` naming any accounts left out.',
    request: getAccountsRequestSchema,
    response: accountListSchema,
  },
  'GET /v1/account/:accountId': {
    tag: 'Accounts',
    summary: 'Get one account',
    request: getAccountRequestSchema,
    response: z.object({
      account: accountSchema,
      canReviewBankConnection: z.boolean().openapi({ description: 'The caller can review the connection serving this unavailable account. Clients also check that the server supports the provider.' }),
    }).passthrough().openapi('AccountResponse'),
  },
  'GET /v1/account/:accountId/shares': {
    tag: 'Accounts',
    summary: 'Get who sees and who may change an account',
    request: getAccountSharesRequestSchema,
    response: accountSharesSchema,
  },
  'GET /v1/account/:accountId/ownership': {
    tag: 'Accounts',
    summary: 'Get each member\u2019s share of an account in per-member net worth',
    request: getAccountOwnershipRequestSchema,
    response: accountOwnershipSchema,
  },
  'GET /v1/account/:accountId/balance-series': {
    tag: 'Accounts',
    summary: 'Get one account’s daily balance',
    description: 'As `GET /v1/account/balance-series`, for one account. 404 for an account the caller cannot see.',
    request: getAccountBalanceSeriesRequestSchema,
    response: balanceSeriesSchema,
  },
  'GET /v1/account/:accountId/metrics': {
    tag: 'Accounts',
    summary: 'Get one account’s balance metrics',
    request: getAccountMetricsRequestSchema,
    response: accountMetricsSchema,
  },
  'GET /v1/account/:accountId/recent-transactions': {
    tag: 'Accounts',
    summary: 'List an account’s recent transactions',
    description: 'At most the five newest rows of an account the caller can see (their own, a shared one, or a private one shared with them), whoever the rows are stored as, without keys: what an account summary shows. A manual account with no transaction yet answers one opening-balance row. Read full rows from `GET /v1/account/{accountId}/transaction`.',
    request: getRecentTransactionsRequestSchema,
    response: listResponse('RecentTransactionList', 'transactions', recentTransactionSchema),
  },
  'GET /v1/account/credit-cards': {
    tag: 'Accounts',
    summary: 'List the credit cards with their open statement',
    description: 'Every credit card account the caller can see that is not closed, each with the statement counting charges today, the installments scheduled in it, and what its closed statements still owe: their balances summed and the earliest due date among them (`overdue` once that date has passed). The figures are those of `GET /v1/account/{accountId}/statements`. With `member`, only the cards that member (or `shared`) holds a part of, as net worth counts them; the figures stay whole. Home\u2019s Credit cards section reads it in one request.',
    request: getCreditCardSummariesRequestSchema,
    response: listResponse('CreditCardSummaryList', 'creditCards', creditCardSummarySchema),
  },
  'GET /v1/account/:accountId/statements': {
    tag: 'Accounts',
    summary: 'List an account’s credit-card statements',
    request: getCreditCardStatementsRequestSchema,
    response: listResponse('CreditCardStatementList', 'statements', creditCardStatementSchema),
  },
  'GET /v1/account/:accountId/statements/:statementDate': {
    tag: 'Accounts',
    summary: 'Get one credit-card statement and its transactions',
    request: getCreditCardStatementDetailRequestSchema,
    response: itemResponse('CreditCardStatementResponse', 'statement', creditCardStatementDetailSchema),
  },
  'GET /v1/account/:accountId/transaction': {
    tag: 'Transactions',
    summary: 'List one account’s transactions',
    request: getAccountTransactionsRequestSchema,
    response: transactionPageSchema,
  },
  'GET /v1/account/account-types': {
    tag: 'Accounts',
    summary: 'List account types',
    response: listResponse('AccountTypeList', 'accountTypes', accountTypeSchema),
  },
  'GET /v1/account/balance-series': {
    tag: 'Accounts',
    summary: 'Get the household’s daily balance',
    description: 'One point per day of the period on the caller’s calendar (`timezone`), never past today: the balances of the accounts the caller can see, summed in their currency from the stored running balances, with today’s point matching `totalBalance` on `GET /v1/account`. Without `fromDate` it starts on the first day an account has a transaction. An account missing a rate or converted amount is left out only on the days it affects and counted in `completeness`.',
    request: getBalanceSeriesRequestSchema,
    response: balanceSeriesSchema,
  },
  'GET /v1/account/cashflow': {
    tag: 'Accounts',
    summary: 'Get household cashflow',
    request: getAccountsCashflowRequestSchema,
    response: cashflowSchema,
  },
  'GET /v1/account/currencies': {
    tag: 'Accounts',
    summary: 'List currencies',
    response: listResponse('CurrencyList', 'currencies', currencySchema),
  },
  'GET /v1/account/financial-institutions': {
    tag: 'Accounts',
    summary: 'List financial institutions',
    response: listResponse('FinancialInstitutionList', 'accountFinancialInstitutions', financialInstitutionSchema),
  },
  'GET /v1/account/forecast': {
    tag: 'Accounts',
    summary: 'Forecast account balances',
    request: getAccountsForecastRequestSchema,
    response: forecastSchema,
  },
  'GET /v1/account/metrics': {
    tag: 'Accounts',
    summary: 'Get household balance metrics',
    request: getAccountsMetricsRequestSchema,
    response: accountMetricsSchema,
  },
  'GET /v1/account/transaction': {
    tag: 'Transactions',
    summary: 'List transactions',
    description: 'Keyset-paginated. Pass `nextCursor` back as `cursor` to fetch the next page.',
    request: getTransactionsRequestSchema,
    response: transactionPageSchema,
  },
  'GET /v1/account/transaction-merchants': {
    tag: 'Transactions',
    summary: 'Search transaction merchants',
    request: getTransactionMerchantsRequestSchema,
    response: listResponse('TransactionMerchantList', 'transactionMerchants', transactionMerchantSchema),
  },
  'GET /v1/account/transaction-merchants/:merchantId/logo': {
    tag: 'Transactions',
    summary: 'Get a merchant’s logo',
    description:
      'The image `MERCHANT_LOGO_URL_TEMPLATE` finds for the merchant’s website, fetched by the server so the logo provider never sees the caller. 404 when the instance sets no template, the merchant has no website or its own `logoUrl`, or the provider has no image.',
    request: getTransactionMerchantLogoRequestSchema,
    response: imageFileSchema,
    contentType: 'image/*',
  },
  'GET /v1/account/transaction-types': {
    tag: 'Transactions',
    summary: 'List transaction types',
    response: listResponse('TransactionTypeList', 'transactionTypes', transactionTypeSchema),
  },
  'GET /v1/account/transaction/:transactionId/attachments': {
    tag: 'Transactions',
    summary: 'List a transaction’s attachments',
    request: listAttachmentsRequestSchema,
    response: listResponse('AttachmentList', 'attachments', attachmentSchema),
  },
  'GET /v1/account/transaction/:transactionId/match/candidates': {
    tag: 'Transactions',
    summary: 'List the bank transactions an entered transaction may be matched with',
    description: 'Those of the same account, currency and direction: the same amount first, then the closest date. At most 30 days away, unless `search` is given. Matching itself is done in the app: it removes one of the two for good, so an API token cannot.',
    request: matchCandidatesRequestSchema,
    response: matchCandidatesSchema,
  },
  'GET /v1/account/transaction/:transactionId/reimbursements': {
    tag: 'Transactions',
    summary: 'List a transaction’s reimbursement links',
    description: 'Refunds linked to this expense, or expenses this refund is linked to, and how much is left to link. A linked amount is taken off the expense’s category spending and off income; balances are unchanged.',
    request: getTransactionReimbursementsRequestSchema,
    response: transactionReimbursementsSchema,
  },
  'GET /v1/account/transaction/:transactionId/reimbursements/suggestions': {
    tag: 'Transactions',
    summary: 'Suggest the other side of a reimbursement link',
    description: 'For a refund: expenses of the 60 days before it, from the same merchant or for at least its amount. For an expense: incoming transactions of the 60 days after it, from the same merchant or for no more than its amount. Same currency only, with something left to link. `search` matches the description or merchant instead.',
    request: getReimbursementSuggestionsRequestSchema,
    response: listResponse('ReimbursementSuggestionList', 'suggestions', reimbursementSuggestionSchema),
  },
  'GET /v1/account/transaction/:transactionId/transfer-preview': {
    tag: 'Transactions',
    summary: 'Check whether an outgoing transfer can add a manual entry and suggest the amount received',
    description: 'Answers 404 `transfer_destination_not_found` for an account that does not exist or that the caller cannot see.',
    request: transferPreviewRequestSchema,
    response: transferPreviewSchema,
  },
  'GET /v1/account/transaction/:transactionId/history': {
    tag: 'Transactions',
    summary: 'List a transaction’s audit history',
    request: getTransactionHistoryRequestSchema,
    response: listResponse('TransactionHistoryList', 'history', transactionHistoryEntrySchema),
  },
  'GET /v1/account/transaction/category-spending': {
    tag: 'Transactions',
    summary: 'Get spending by category',
    request: getCategorySpendingRequestSchema,
    response: categorySpendingSchema,
  },
  'GET /v1/account/transaction/review-summary': {
    tag: 'Transactions',
    summary: 'Get the transaction review summary',
    response: transactionReviewSummarySchema,
  },
  'PATCH /v1/account/:accountId': {
    tag: 'Accounts',
    summary: 'Update an account',
    description: 'Answers 200 with no body. A new `openingBalance` or `openingBalanceDate` (a manual account only) also rebuilds the account\'s running balances in the background, and the 200 then carries the operation to follow on `GET /v1/operations/{operationId}`. Read the account from `GET /v1/account/{accountId}`.',
    request: updateAccountRequestSchema,
    response: operationStartedSchema,
    bodyOnlyWhen: 'when the request changes the opening balance or its date',
  },
  'PATCH /v1/account/transaction': {
    tag: 'Transactions',
    summary: 'Bulk update transactions',
    description: 'Categorise, hide or unhide, mark reviewed, or add and remove tags on many transactions in one request. Select them with `transactionIds`, or with `filter`, the filters of `GET /v1/account/transaction` (every matching row, hidden ones only with `includeHidden`). At most 5,000 transactions; a filter matching more is refused with `bulk_selection_too_large`. A filter key the list does not take is an error. A recategorization answers a `ruleSuggestion` as `PATCH /v1/account/transaction/:transactionId` does, counting each row it moved.',
    request: updateTransactionsRequestSchema,
    response: z.object({ ruleSuggestion: ruleSuggestionSchema.nullable() }).passthrough().openapi('BulkTransactionUpdateResponse'),
  },
  'PATCH /v1/account/transaction/:transactionId': {
    tag: 'Transactions',
    summary: 'Update a transaction',
    description: `A category change that repeats a pattern of the token owner's own recategorizations (the same merchant or description prefix moved to the same category at least ${RULE_SUGGESTION_POLICY.minMatches} times within ${RULE_SUGGESTION_POLICY.windowDays} days) answers a \`ruleSuggestion\`; otherwise it is null. An amount edit keeps the transaction's direction: \`updatedAmount\` takes the sign of the amount before any edit, and its own sign counts only when that amount is 0 or missing. It cannot be larger than that amount, unless the server worked that amount out from another currency or you say what the account was charged. \`updatedAmount\` is in the currency the transaction is shown in; send the account's currency code as \`settlementCurrency\` to say what the account was charged for a purchase in another currency. An amount or a date can be refused, and nothing is changed: above the amount before any edit (400 \`transaction_amount_above_original\`, with that amount in \`details.max\` and its currency in \`details.currency\`); in a currency that is neither the transaction's nor its account's or, for a transaction the bank sent, in any but its own, its account's included (400 \`transaction_currency_mismatch\`); a date on a transaction that keeps its one date, or a null one with no bank's date to go back to (400 \`transaction_date_not_editable\`); what the account was charged while a refund, a loan repayment or an expense group counts on the amount in the transaction's own currency (409 \`transaction_linked_in_own_currency\`); or a repayment of a loan that no longer fits, or that would take the loan below zero (409 or 400 \`transaction_has_loan_repayment\`): change the repayment in the loan first. The incoming entry added for a transfer to a manual account (\`transferIncoming\`) takes the payment's new amount in the same request. It keeps its own when it was changed since, is in another currency, is linked to a refund, a loan repayment or an expense group, or when its account is closed or connected to a bank; and a payment that becomes zero or money in is no longer its transfer. The edit is then saved and the entry stays, unless you send \`asksAboutEntry: true\` and can see the entry's account: the answer is a 409 \`transfer_decision_required\` and nothing is changed. Its \`details\` are texts: \`reason\` (\`amount_differs\`, \`currency\`, \`linked\`, \`account_closed\`, \`account_connected\`, \`read_only\` or \`transfer_ends\`), \`answers\` (separated by commas: \`update\`, \`keep\`, \`delete\`), \`question\`, the signed \`entryAmount\` and \`paymentAmount\` with \`entryCurrency\` and \`paymentCurrency\`, and with \`currency\` a \`suggestedAmount\` when there is a rate for the day. Send the same request again with the answer as \`pairedEntry\` and that \`question\` as \`pairedEntryQuestion\`; \`update\` in another currency also needs the amount received as \`pairedEntryAmount\`. Leave \`pairedEntryAmount\` out in the same currency: it is refused. Once you have answered \`transfer_ends\`, the payment becomes an ordinary payment (\`PAYMENT\`), also when the request names the type or destination it had. If the payment or the entry changed in between, you are asked again. An edit that undoes the transfer or changes where it went answers the same 409 without \`details\`: send it again with \`pairedEntry\` as \`keep\` or \`delete\`. A transfer's destination can be refused, and nothing is changed: an account, portfolio or goal that does not exist or that the caller cannot see (404 \`transfer_destination_not_found\`); or, when \`transferIncoming\` adds the other side, an account that is closed or connected to a bank (400 \`transfer_destination_not_manual\`), or a transfer that already has its other side (409 \`transfer_already_linked\`).`,
    request: updateTransactionRequestSchema,
    response: z.object({ ruleSuggestion: ruleSuggestionSchema.nullable(), transaction: updatedTransactionSchema }).passthrough().openapi('TransactionUpdateResponse'),
  },
  'POST /v1/account/:accountId/transaction': {
    tag: 'Transactions',
    summary: 'Create a transaction on an account',
    description: 'An amount in another currency than the account\'s is stored in the account\'s, converted at the rate for the transaction\'s day, with the amount sent as the original one. With no rate for the day the answer is a 422 `account_amount_required`, with `details.accountCurrency` and `details.transactionCurrency`, and nothing is stored: send what the account was charged as `settlementAmount` in the account\'s currency, and the purchase\'s own amount as `originalAmount` and `originalCurrencyId`.',
    request: createTransactionRequestSchema,
    status: 201,
    response: z.object({ possibleDuplicate: z.boolean() }).passthrough(),
  },
  'POST /v1/account/offline': {
    tag: 'Accounts',
    summary: 'Create a manual account',
    description: 'Set `returnAccountKey` to true to receive the new account key. Otherwise the response has no JSON body.',
    request: createOfflineAccountRequestSchema,
    status: 201,
    response: z.object({ accountKey: z.number().int().positive() }),
    bodyOnlyWhen: 'when returnAccountKey is true',
  },
  'POST /v1/account/transaction/:transactionId/reimbursements': {
    tag: 'Transactions',
    summary: 'Link a refund to the expense it reimburses',
    description: 'The path transaction is the refund (money in). Both must be in the same settlement currency (400 `reimbursement_currency_mismatch`), and the links on either side cannot exceed its amount (400 `reimbursement_amount_exceeded`). Unlinking needs a session: a token cannot delete.',
    request: linkReimbursementRequestSchema,
    status: 201,
    response: itemResponse('ReimbursementLinkResponse', 'link', reimbursementLinkSchema),
  },
  'PUT /v1/account/transaction/:transactionId/splits': {
    tag: 'Transactions',
    summary: 'Replace a transaction’s splits',
    description: 'Answers the transaction\u2019s amounts, category and lines, not a full list row: read that from `GET /v1/account/transaction`.',
    request: setTransactionSplitsRequestSchema,
    response: itemResponse('SplitTransactionResponse', 'transaction', splitTransactionSchema),
  },
  'PUT /v1/account/transaction/:transactionId/tags': {
    tag: 'Transactions',
    summary: 'Replace a transaction’s tags',
    request: setTransactionTagsRequestSchema,
    response: listResponse('TagList', 'tags', tagSchema),
  },

  // ---------------------------------------------------------------------------
  // Budgets
  // ---------------------------------------------------------------------------
  'GET /v1/budget': {
    tag: 'Budgets',
    summary: 'List budgets',
    response: listResponse('BudgetList', 'budgets', budgetListItemSchema),
  },
  'GET /v1/budget/full': {
    tag: 'Budgets',
    summary: 'List budgets with their categories and amounts',
    request: getBudgetsFullRequestSchema,
    response: listResponse('BudgetCurrentMonthList', 'budgets', budgetCurrentMonthSchema),
  },
  'GET /v1/budget/:budgetKey': {
    tag: 'Budgets',
    summary: 'Get one budget',
    request: getBudgetRequestSchema,
    response: itemResponse('BudgetResponse', 'budget', budgetSchema),
  },
  'GET /v1/budget/:budgetKey/accounts': {
    tag: 'Budgets',
    summary: 'List the accounts linked to a budget',
    request: getBudgetRequestSchema,
    response: listResponse('BudgetAccountList', 'accounts', budgetAccountSchema),
  },
  'GET /v1/budget/:budgetKey/forecast': {
    tag: 'Budgets',
    summary: 'Forecast a budget',
    request: getBudgetForecastRequestSchema,
    response: budgetForecastSchema,
  },
  'GET /v1/budget/:budgetKey/suggestions': {
    tag: 'Budgets',
    summary: 'Suggest budget amounts',
    request: getBudgetSuggestionsRequestSchema,
    response: budgetSuggestionListSchema,
  },
  'GET /v1/budget/:budgetKey/:year/:month': {
    tag: 'Budgets',
    summary: 'Get a budget template for a month',
    request: getBudgetTemplateByYearAndMonthRequestSchema,
    response: budgetMonthResponseSchema,
  },
  'GET /v1/budget/:budgetKey/:year': {
    tag: 'Budgets',
    summary: 'Get a budget template for a year',
    request: getBudgetTemplateByYearRequestSchema,
    response: budgetYearResponseSchema,
  },
  'GET /v1/budget/:budgetKey/:year/until/:month': {
    tag: 'Budgets',
    summary: 'Get a budget template from January to a month',
    request: getBudgetTemplateByYearUntilMonthRequestSchema,
    response: budgetYearResponseSchema,
  },
  'POST /v1/budget': {
    tag: 'Budgets',
    summary: 'Create a budget',
    description: 'Answers 201 with the new budget\'s key. Read the budget from `GET /v1/budget/{budgetKey}`.',
    request: createBudgetRequestSchema,
    status: 201,
    response: budgetCreatedSchema,
  },
  'POST /v1/budget/:budgetKey/category': {
    tag: 'Budgets',
    summary: 'Add a category to a budget',
    description: 'Adds a subcategory to the budget, for every month of the current year and of any later year the budget already has. A budget holds subcategories only: a top-level category, whose figures are the sum of its subcategories\', answers 404 as an unknown one does. Answers 201 with no body. Read the budget\'s categories from `GET /v1/budget/{budgetKey}/{year}/{month}`.',
    request: addBudgetCategoryRequestSchema,
    status: 201,
    noContent: true,
  },
  'POST /v1/budget/:budgetKey/incomes': {
    tag: 'Budgets',
    summary: 'Add incomes to a budget',
    description: 'Adds incomes to an existing budget. For one-time income send `recurrency` ONE_TIME, `isRecurrent` false, `oneTimeMonth` as YYYYMM and the full `amount`. For recurring income send its monthly equivalent as `amount`, in the budget\'s currency, positive and with at most the decimals the currency has, or 2 when it has fewer, beside the frequency it is paid at, as when creating a budget. To replace one of the budget\'s incomes instead of adding a second one, name it in `replaceIncomeKey` (its `budgetTemplateIncomeKey`, as `GET /v1/budget/full` and this route list it): its amount and frequency change, and it keeps its name. An income without `replaceIncomeKey` is added, even beside one of the same name. A key that is not one of this budget\'s incomes, or named by two incomes, answers 400 and changes nothing. Answers with all of the budget\'s incomes.',
    request: addBudgetIncomesRequestSchema,
    response: listResponse('BudgetIncomeList', 'incomes', budgetIncomeSchema),
  },
  'PATCH /v1/budget/:budgetKey/incomes/:incomeKey': {
    tag: 'Budgets',
    summary: 'Change a budget\'s income',
    description: 'Changes one of a budget\'s incomes, named by its `budgetTemplateIncomeKey`. Send only the fields to change; the others stay as they are. Use the same fields as when adding an income. For recurring payments send the monthly equivalent as `amount`. A new `recurrency` does not change it, so send both when one payment stays the same and how often it comes changes. Category amounts stay as they are. An income that is not one of this budget\'s answers 404. Answers with all of the budget\'s incomes.',
    request: updateBudgetIncomeRequestSchema,
    response: listResponse('BudgetIncomeList', 'incomes', budgetIncomeSchema),
  },
  'PATCH /v1/budget/:budgetKey': {
    tag: 'Budgets',
    summary: 'Update a budget',
    description: 'Answers 200 with no body. Read the budget from `GET /v1/budget/{budgetKey}`.',
    request: updateBudgetRequestSchema,
    noContent: true,
  },
  'PATCH /v1/budget/:budgetKey/accounts': {
    tag: 'Budgets',
    summary: 'Replace the accounts linked to a budget',
    description: 'Answers 200 with no body. Read the linked accounts from `GET /v1/budget/{budgetKey}/accounts`.',
    request: updateBudgetAccountsRequestSchema,
    noContent: true,
  },
  'PATCH /v1/budget/:budgetKey/:budgetTemplateCategoryKey': {
    tag: 'Budgets',
    summary: 'Update a budget template category',
    description: 'Replaces the accounts linked to one category row of the budget. An empty `accountKeys` answers 400 and changes nothing while another row of the same month links an account: budget alerts need every row of a month to link its accounts. Answers 200 with no body.',
    request: updateBudgetTemplateRequestSchema,
    noContent: true,
  },
  'PATCH /v1/budget/:budgetKey/:year/:month/:categoryKey': {
    tag: 'Budgets',
    summary: 'Update a category amount for a month',
    description: 'Changes a category\'s plan, recurrence, rollover or adjustment. The plan, recurrence and rollover also change in the following months unless `applyToFollowingMonths` is false; an adjustment is always this month\'s only. One that takes out more than the category has left answers 400 with the code `budget_adjustment_over_left`. Answers 200 with no body. Read the month from `GET /v1/budget/{budgetKey}/{year}/{month}`.',
    request: updateBudgetCategoryAmountRequestSchema,
    noContent: true,
  },

  // ---------------------------------------------------------------------------
  // Categories
  // ---------------------------------------------------------------------------
  'GET /v1/category': {
    tag: 'Categories',
    summary: 'List categories',
    description: 'The top-level categories, built-in and the household\u2019s own, each with its children.',
    response: listResponse('CategoryList', 'categories', categoryWithChildrenSchema),
  },
  'POST /v1/category': {
    tag: 'Categories',
    summary: 'Create a category',
    description: 'Answers the new category\u2019s key, name, colour, icon and "counts as spending". Read it whole from `GET /v1/category`.',
    request: createCategoryRequestSchema,
    status: 201,
    response: itemResponse('SavedCategoryResponse', 'category', savedCategorySchema),
  },
  'PATCH /v1/category/:categoryId': {
    tag: 'Categories',
    summary: 'Update a category',
    request: updateCategoryRequestSchema,
    response: itemResponse('SavedCategoryResponse', 'category', savedCategorySchema),
  },

  // ---------------------------------------------------------------------------
  // Goals
  // ---------------------------------------------------------------------------
  'GET /v1/goals': {
    tag: 'Goals',
    summary: 'List goals',
    request: listGoalsRequestSchema,
    response: listResponse('GoalList', 'goals', goalWithSummarySchema),
  },
  'GET /v1/goals/available-to-assign': {
    tag: 'Goals',
    summary: 'Get the amount available to assign to goals',
    description: 'In the reader’s currency, or in `currency`: ask for a goal’s own before assigning money to it.',
    request: availableToAssignRequestSchema,
    response: z.object({
      availableToAssign: z.number().describe('The household\u2019s open account balances less the money its goals hold, in the currency asked for; never below 0.'),
      currency: z.string().describe('The currency `availableToAssign` is in.'),
      heldInBudget: z.object({
        amount: z.number().describe('Above 0, in the currency of `availableToAssign`. It can be more than `availableToAssign`, when goals or an account\u2019s balance took some of the money.'),
        isComplete: z.boolean().describe('False when some spending behind the amount could not be converted, so it is not exact.'),
      }).nullable().optional().describe('The money that categories of the budget that counts goals kept from earlier months, adjustments included, and have not spent in the current budget month. For information only: `availableToAssign` is not lowered by it. Null when no budget counts goals, nothing is held, no exchange rate converts it, or the budget could not be read.'),
      exchangeRateMissing: z.boolean().optional().describe('Whether an exchange rate from or to that currency is missing, so that some money, or all of it, cannot be assigned.'),
      isComplete: z.boolean().describe('False when an account or a goal is left out: no rate converts it, or the account has no balance yet.'),
      unconvertedAccounts: z.number().int().describe('Accounts left out because they have no balance yet, or no rate converts them into the currency asked for.'),
    }).passthrough().openapi('AvailableToAssign'),
  },
  'GET /v1/goals/debt-strategy': {
    tag: 'Goals',
    summary: 'Get the debt payoff strategy',
    response: debtStrategySchema,
  },
  'GET /v1/goals/left-to-pay': {
    tag: 'Goals',
    summary: 'Get what goals can still pay toward a transaction',
    description: 'For an expense you can change. What goals already paid is taken off; a payment that was undone is not.',
    request: goalLeftToPayRequestSchema,
    response: z.object({
      amounts: z.array(z.object({
        currency: z.string().describe('The currency of the goals this is for.'),
        max: z.number().describe('The most a goal in that currency can pay, whatever the goal holds; 0 when nothing is left.'),
      })).describe('One entry per currency the transaction has an amount in: its owner\u2019s main one and its account\u2019s. Each is the whole of what is left, so they are not added up.'),
      isComplete: z.boolean().describe('False when a goal paid in a currency the transaction has no amount in any longer, so its share is not known: nothing more can be paid then. Otherwise a `max` of 0 means that goals already pay for all of it.'),
    }).passthrough().openapi('GoalLeftToPay'),
  },
  'GET /v1/goals/:goalKey/activity': {
    tag: 'Goals',
    summary: 'List a goal’s activity',
    request: goalActivityQueryRequestSchema,
    response: goalActivitySchema,
  },
  'POST /v1/goals': {
    tag: 'Goals',
    summary: 'Create a goal',
    description: 'Answers the new goal as `GET /v1/goals/{goalKey}` reads it.',
    request: createGoalRequestSchema,
    status: 201,
    response: itemResponse('GoalResponse', 'goal', goalSchema),
  },
  'POST /v1/goals/:goalKey/assign': {
    tag: 'Goals',
    summary: 'Assign money to a goal',
    description: '`amount` is in the goal’s currency. Answers the goal and its new summary as `GET /v1/goals/{goalKey}` reads them.',
    request: assignGoalMoneyRequestSchema,
    response: goalDetailSchema,
  },
  'POST /v1/goals/:goalKey/move-out': {
    tag: 'Goals',
    summary: 'Move money out of a goal',
    description: '`amount` is in the goal’s currency. Answers the goal and its new summary as `GET /v1/goals/{goalKey}` reads them.',
    request: moveGoalMoneyOutRequestSchema,
    response: goalDetailSchema,
  },
  'POST /v1/goals/:goalKey/fund-transaction': {
    tag: 'Goals',
    summary: 'Pay for a transaction from a goal',
    description: '`amount` is in the goal’s currency, which has to be the currency of the transaction’s account or the one its amount is converted into (400 `goal_currency_not_payable` otherwise, or while that amount is missing). Several goals, in either currency, can pay for one transaction: each pays a share of it, and together no more than all of it (400 `goal_funding_exceeds_transaction`; `details.max` is the most the goal can pay). The transaction stays an ordinary expense.',
    request: fundGoalTransactionRequestSchema,
    response: itemResponse('GoalFundingResponse', 'funding', goalFundingSchema),
  },
  'POST /v1/goals/:goalKey/accounts': {
    tag: 'Goals',
    summary: 'Link an account to a goal',
    request: goalAccountLinkRequestSchema,
    status: 201,
    response: itemResponse('GoalAccountLinkResponse', 'link', goalAccountLinkSchema),
  },
  'POST /v1/goals/:goalKey/restore': {
    tag: 'Goals',
    summary: 'Restore a deleted goal',
    description: 'Answers the goal as `GET /v1/goals/{goalKey}` reads it.',
    request: goalParamsRequestSchema,
    response: itemResponse('GoalResponse', 'goal', goalSchema),
  },
  'GET /v1/goals/:goalKey': {
    tag: 'Goals',
    summary: 'Get one goal',
    request: goalParamsRequestSchema,
    response: goalDetailSchema,
  },
  'PATCH /v1/goals/:goalKey': {
    tag: 'Goals',
    summary: 'Update a goal',
    description: 'Answers the goal as `GET /v1/goals/{goalKey}` reads it.',
    request: updateGoalRequestSchema,
    response: itemResponse('GoalResponse', 'goal', goalSchema),
  },

  // ---------------------------------------------------------------------------
  // Loans
  // ---------------------------------------------------------------------------
  'GET /v1/loan': {
    tag: 'Loans',
    summary: 'List loans',
    request: loanViewerSchema,
    response: listResponse('LoanList', 'loans', loanSchema),
  },
  'GET /v1/loan/overview': {
    tag: 'Loans',
    summary: 'Get the loan overview',
    request: loanViewerSchema,
    response: itemResponse('LoanOverviewResponse', 'overview', loanOverviewSchema),
  },
  'GET /v1/loan/:loanId': {
    tag: 'Loans',
    summary: 'Get one loan',
    request: loanRequestSchema,
    response: itemResponse('LoanResponse', 'loan', loanSchema),
  },
  'GET /v1/loan/:loanId/summary': {
    tag: 'Loans',
    summary: 'Get a loan summary',
    request: loanRequestSchema,
    description: 'The same answer as `GET /v1/loan/{loanId}`.',
    response: itemResponse('LoanResponse', 'loan', loanSchema),
  },
  'GET /v1/loan/:loanId/projection': {
    tag: 'Loans',
    summary: 'Project a loan’s payoff',
    request: loanProjectionSchema,
    response: itemResponse('LoanProjectionResponse', 'projection', loanProjectionResponseSchema),
  },
  'GET /v1/loan/:loanId/schedule': {
    tag: 'Loans',
    summary: 'Get a loan repayment schedule',
    request: loanRequestSchema,
    response: itemResponse('LoanScheduleResponse', 'schedule', loanScheduleSchema),
  },
  'GET /v1/loan/:loanId/adjustments': {
    tag: 'Loans',
    summary: 'List a loan’s balance adjustments',
    description: 'Lender balance corrections, fees, capitalized interest and other principal changes, oldest first. A balance correction sets the balance from its date on.',
    request: loanAdjustmentListSchema,
    response: listResponse('LoanAdjustmentList', 'adjustments', loanAdjustmentSchema),
  },
  'GET /v1/loan/:loanId/rate-periods': {
    tag: 'Loans',
    summary: 'List a loan’s rate changes',
    description: 'Each rate applies from its effective date until the next one; before the first, the loan’s own rate applies.',
    request: loanRatePeriodsSchema,
    response: listResponse('LoanRatePeriodList', 'ratePeriods', loanRatePeriodSchema),
  },
  'GET /v1/loan/:loanId/repayments': {
    tag: 'Loans',
    summary: 'List a loan’s repayments',
    request: loanRequestSchema,
    response: listResponse('LoanRepaymentList', 'repayments', loanRepaymentSchema),
  },
  'GET /v1/loan/:loanId/repayment-candidates': {
    tag: 'Loans',
    summary: 'List transactions that could repay a loan',
    request: repaymentCandidatesSchema,
    response: listResponse('LoanRepaymentCandidateList', 'candidates', loanRepaymentCandidateSchema),
  },

  // ---------------------------------------------------------------------------
  // Manual assets
  // ---------------------------------------------------------------------------
  'GET /v1/manual-assets': {
    tag: 'Manual assets',
    summary: 'List manual assets',
    request: manualAssetViewerSchema,
    response: manualAssetListSchema,
  },
  'GET /v1/manual-assets/:manualAssetId': {
    tag: 'Manual assets',
    summary: 'Get one manual asset',
    description: 'A crypto wallet (kind `crypto_wallet`) also carries `wallet`: its public addresses, their sync status and tokens. Null for other kinds.',
    request: manualAssetRequestSchema,
    response: manualAssetDetailSchema,
  },
  'GET /v1/manual-assets/:manualAssetId/valuations': {
    tag: 'Manual assets',
    summary: 'List a manual asset’s valuations',
    request: manualAssetParamsSchema,
    response: listResponse('ValuationList', 'valuations', valuationSchema),
  },

  // ---------------------------------------------------------------------------
  // Net worth
  // ---------------------------------------------------------------------------
  'GET /v1/net-worth': {
    tag: 'Net worth',
    summary: 'Get the current net worth',
    description: 'With `member`, one member\u2019s net worth (or `shared`): each account they hold a share of counts at that share (`rows[].sharePercent` when it is not all of it), an account with no shares counts wholly for its owner, or for Shared when joint. The members\u2019 figures and Shared add up to the household\u2019s.',
    request: netWorthQuerySchema,
    response: netWorthSchema,
  },
  'GET /v1/net-worth/history': {
    tag: 'Net worth',
    summary: 'Get net worth history',
    description: 'The points start when the first account, portfolio, manual asset or loan counted existed, so there can be fewer months than asked for. Each point counts what could be valued on its day. `isComplete` is false when something counted could not be, and a total is null when nothing it counts is known (`totalNetWorth` stays 0 where a portfolio recorded at 0 before it ever had a price is all there is). A month that closes on such a zero, or on a day on which only some of a portfolio\'s holdings had a price, has `isComplete` false on all its points. A point can say `isComplete` true while `portfoliosTotal` is null, when a later day of its month is the incomplete one.',
    request: netWorthHistoryQuerySchema,
    response: netWorthHistorySchema,
  },

  // ---------------------------------------------------------------------------
  // Operations
  // ---------------------------------------------------------------------------
  'GET /v1/operations/:operationId': {
    tag: 'Operations',
    summary: 'Get a background operation',
    request: z.object({ params: z.object({ operationId: z.string() }) }),
    response: operationSchema,
  },

  // ---------------------------------------------------------------------------
  // Portfolio
  // ---------------------------------------------------------------------------
  'GET /v1/portfolio': {
    tag: 'Portfolio',
    summary: 'List portfolios',
    response: listResponse('PortfolioList', 'portfolios', portfolioListItemSchema),
  },
  'GET /v1/portfolio/dashboard': {
    tag: 'Portfolio',
    summary: 'Get the aggregate portfolio dashboard',
    request: getAggregateDashboardRequestSchema,
    response: portfoliosDashboardSchema,
  },
  'GET /v1/portfolio/performance': {
    tag: 'Portfolio',
    summary: 'Get aggregate portfolio performance',
    request: getAggregatePerformanceRequestSchema,
    response: performanceSchema,
  },
  'GET /v1/portfolio/allocation': {
    tag: 'Portfolio',
    summary: 'Get the aggregate portfolio allocation',
    request: getAggregateAllocationRequestSchema,
    response: allocationSchema,
  },
  'GET /v1/portfolio/top-movers': {
    tag: 'Portfolio',
    summary: 'Get the aggregate top movers',
    request: getAggregateTopMoversRequestSchema,
    response: topMoversSchema,
  },
  'GET /v1/portfolio/transactions': {
    tag: 'Portfolio',
    summary: 'List portfolio transactions across portfolios',
    description: 'Keyset-paginated, newest first. Pass `nextCursor` back as `cursor` to fetch the next page.',
    request: getPortfoliosTransactionRequestSchema,
    response: portfolioTransactionPageSchema,
  },
  'GET /v1/portfolio/holdings': {
    tag: 'Portfolio',
    summary: 'List holdings across portfolios',
    request: getAggregateHoldingsRequestSchema,
    response: listResponse('HoldingList', 'holdings', holdingSchema),
  },
  'GET /v1/portfolio/brokers': {
    tag: 'Portfolio',
    summary: 'List brokers',
    response: listResponse('BrokerList', 'brokers', brokerSchema),
  },
  'GET /v1/portfolio/transaction-types': {
    tag: 'Portfolio',
    summary: 'List portfolio transaction types',
    response: listResponse('PortfolioTransactionTypeList', 'transactionTypes', portfolioTransactionTypeSchema),
  },
  'GET /v1/portfolio/metrics': {
    tag: 'Portfolio',
    summary: 'Get portfolio metrics',
    request: getPortfoliosMetricsRequestSchema,
    response: metricsSchema,
  },
  'GET /v1/portfolio/calendar': {
    tag: 'Portfolio',
    summary: 'Get the portfolio dividend and earnings calendar',
    request: getAggregatePortfolioReadRequestSchema,
    response: portfolioCalendarSchema,
  },
  'GET /v1/portfolio/dividend-income': {
    tag: 'Portfolio',
    summary: 'Get aggregate dividend income',
    request: getAggregatePortfolioReadRequestSchema,
    response: dividendIncomeSchema,
  },
  'GET /v1/portfolio/realized-gains': {
    tag: 'Portfolio',
    summary: 'Get realized gains per sale, asset and year',
    request: getRealizedGainsRequestSchema,
    response: realizedGainsSchema,
  },
  'GET /v1/portfolio/holding/:symbol/analyst': {
    tag: 'Portfolio',
    summary: 'Get analyst data for a holding',
    description: 'Always answers 404 with code `not_found` for now: no market-data provider covers it.',
    request: getHoldingMarketDataRequestSchema,
    response: z.object({ analyst: z.record(z.string(), z.unknown()) }).passthrough(),
  },
  'GET /v1/portfolio/holding/:symbol/valuation': {
    tag: 'Portfolio',
    summary: 'Get a valuation for a holding',
    description: 'Always answers 404 with code `not_found` for now: no market-data provider covers it.',
    request: getHoldingMarketDataRequestSchema,
    response: z.object({ valuation: z.record(z.string(), z.unknown()) }).passthrough(),
  },
  'GET /v1/portfolio/holding/:financialAssetKey/totals': {
    tag: 'Portfolio',
    summary: 'Get what a holding’s trades add up to',
    description: 'Bought, sold, dividends and net invested in the caller’s currency, each trade converted at the rate of its day; a trade with no rate is left out and counted in `completeness`. One portfolio with `portfolioId`, else every portfolio the combined views cover; `memberKeys` narrows either to the portfolios those members own.',
    request: getHoldingTotalsRequestSchema,
    response: holdingTotalsSchema,
  },
  'GET /v1/portfolio/holding/:financialAssetKey/prices': {
    tag: 'Portfolio',
    summary: 'List a security’s daily prices, with the household’s manual prices',
    request: getAssetPriceHistoryRequestSchema,
    response: assetPriceHistorySchema,
  },
  'GET /v1/portfolio/holding/:financialAssetKey/prices/:date': {
    tag: 'Portfolio',
    summary: 'Get a security’s price on a day, and the household’s manual price for it',
    request: getAssetPriceOverrideRequestSchema,
    response: assetPriceOnDaySchema,
  },
  'GET /v1/portfolio/:portfolioId': {
    tag: 'Portfolio',
    summary: 'Get one portfolio',
    request: getPortfolioRequestSchema,
    response: itemResponse('PortfolioResponse', 'portfolio', portfolioSchema),
  },
  'GET /v1/portfolio/:portfolioId/history-status': {
    tag: 'Portfolio',
    summary: 'Get a portfolio’s history status',
    request: getPortfolioHistoryStatusRequestSchema,
    response: portfolioHistoryStatusSchema,
  },
  'GET /v1/portfolio/:portfolioId/dashboard': {
    tag: 'Portfolio',
    summary: 'Get a portfolio dashboard',
    description: 'Returns 404 with code `not_found` when the portfolio does not exist or is unavailable to the caller.',
    request: getPortfolioDashboardRequestSchema,
    response: portfolioDashboardSchema,
  },
  'GET /v1/portfolio/:portfolioId/performance': {
    tag: 'Portfolio',
    summary: 'Get a portfolio’s performance',
    request: getPortfolioPerformanceRequestSchema,
    response: performanceSchema,
  },
  'GET /v1/portfolio/:portfolioId/allocation': {
    tag: 'Portfolio',
    summary: 'Get a portfolio’s allocation',
    request: getPortfolioAllocationRequestSchema,
    response: allocationSchema,
  },
  'GET /v1/portfolio/:portfolioId/top-movers': {
    tag: 'Portfolio',
    summary: 'Get a portfolio’s top movers',
    request: getPortfolioTopMoversRequestSchema,
    response: topMoversSchema,
  },
  'GET /v1/portfolio/:portfolioId/transactions': {
    tag: 'Portfolio',
    summary: 'List a portfolio’s transactions',
    description: 'Keyset-paginated, newest first. Pass `nextCursor` back as `cursor` to fetch the next page.',
    request: getPortfolioTransactionRequestSchema,
    response: portfolioTransactionPageSchema,
  },
  'GET /v1/portfolio/:portfolioId/holdings': {
    tag: 'Portfolio',
    summary: 'List a portfolio’s holdings',
    request: getPortfolioHoldingsRequestSchema,
    response: listResponse('HoldingList', 'holdings', holdingSchema),
  },
  'GET /v1/portfolio/:portfolioId/holding/:financialAssetKey/lots': {
    tag: 'Portfolio',
    summary: 'List a holding’s lots',
    request: getPortfolioHoldingLotsRequestSchema,
    response: holdingLotsSchema,
  },
  'GET /v1/portfolio/:portfolioId/redemption-estimate': {
    tag: 'Portfolio',
    summary: 'Estimate what redeeming a savings certificate pays',
    description: 'The value on the day, interest included, of the oldest subscriptions still held, in euros. It is an estimate from published rates. `estimatedAmount` is null when WonderMoney can’t value the série, or when less than `quantity` is held.',
    request: getCertificateRedemptionEstimateRequestSchema,
    response: z.object({ currencyCode: z.literal('EUR'), estimatedAmount: z.number().nullable() }),
  },
  'GET /v1/portfolio/:portfolioId/dividend-income': {
    tag: 'Portfolio',
    summary: 'Get a portfolio’s dividend income',
    request: getPortfolioRequestSchema,
    response: dividendIncomeSchema,
  },

  // ---------------------------------------------------------------------------
  // Import sessions
  // ---------------------------------------------------------------------------
  'GET /v1/portfolio-import-sessions/:importSessionId': {
    tag: 'Import sessions',
    summary: 'Get a portfolio import session preview',
    request: getPortfolioImportSessionPreviewRequestSchema,
    response: importPreviewSchema,
  },
  'GET /v1/transaction-import-sessions/:importId': {
    tag: 'Import sessions',
    summary: 'Get a transaction import session',
    request: getTransactionImportSchema,
    response: importSessionResponseSchema,
  },

  // ---------------------------------------------------------------------------
  // Recurring
  // ---------------------------------------------------------------------------
  'GET /v1/recurring': {
    tag: 'Recurring',
    summary: 'List recurring series',
    request: recurringListSchema,
    response: listResponse('RecurringSeriesList', 'items', recurringSeriesSchema),
  },
  'GET /v1/recurring/summary': {
    tag: 'Recurring',
    summary: 'Get the recurring summary',
    description: 'What the items expected to go on take in a month: the confirmed ones and those detected with high confidence. The totals beside `currencyTotals` add up every currency\u2019s figures without converting them, so read `currencyTotals` when more than one is listed.',
    response: recurringSummarySchema,
  },
  'GET /v1/recurring/occurrences': {
    tag: 'Recurring',
    summary: 'List recurring occurrences',
    request: recurringOccurrencesQuerySchema,
    response: z.looseObject({ installments: z.array(recurringInstallmentSchema), items: z.array(recurringOccurrenceSchema) }).openapi('RecurringOccurrenceList'),
  },

  // ---------------------------------------------------------------------------
  // Installment plans
  // ---------------------------------------------------------------------------
  'GET /v1/installment-plans': {
    tag: 'Installment plans',
    summary: 'List installment plans',
    request: listInstallmentPlansRequestSchema,
    response: listResponse('InstallmentPlanList', 'installmentPlans', installmentPlanSchema),
  },
  'GET /v1/installment-plans/commitments': {
    tag: 'Installment plans',
    summary: 'Get each card’s remaining installment commitment',
    request: listInstallmentCommitmentsRequestSchema,
    response: listResponse('InstallmentCommitmentList', 'commitments', installmentCommitmentSchema),
  },
  'GET /v1/installment-plans/suggestions': {
    tag: 'Installment plans',
    summary: 'List suggested installment plans from posted transactions',
    request: listInstallmentSuggestionsRequestSchema,
    response: listResponse('InstallmentSuggestionList', 'suggestions', installmentSuggestionSchema),
  },
  'GET /v1/installment-plans/:installmentPlanId': {
    tag: 'Installment plans',
    summary: 'Get one installment plan and its installments',
    request: getInstallmentPlanRequestSchema,
    response: itemResponse('InstallmentPlanResponse', 'installmentPlan', installmentPlanDetailSchema),
  },

  // ---------------------------------------------------------------------------
  // Reports
  // ---------------------------------------------------------------------------
  'GET /v1/reports/spending-by-category': {
    tag: 'Reports',
    summary: 'Report spending by category',
    request: reportsQuerySchema,
    response: spendingByCategoryReportSchema,
  },
  'GET /v1/reports/spending-vs-normal': {
    tag: 'Reports',
    summary: 'Compare this month’s spending with its three-month normal',
    description:
      'Returns category spending for one month against the same-days average of the previous three months. ' +
      'The `accountKeys`, `categoryKeys`, `memberKeys`, `tagKeys`, and `timezone` filters apply; pending transactions are included, ' +
      'transfers and non-spending categories are excluded, and amounts use the viewer’s currency.',
    request: spendingVsNormalQuerySchema,
    response: spendingVsNormalReportSchema,
  },
  'GET /v1/reports/spending-by-category.csv': {
    tag: 'Reports',
    summary: 'Export spending by category as CSV',
    description: 'Columns: `categoryKey`, `parentKey`, `name`, `color`, `totalAmount`, `transactionCount`, `percentOfTotal`.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/cashflow': {
    tag: 'Reports',
    summary: 'Report cashflow',
    request: reportsQuerySchema,
    response: cashflowReportSchema,
  },
  'GET /v1/reports/cashflow.csv': {
    tag: 'Reports',
    summary: 'Export cashflow as CSV',
    description: 'Columns: `month`, `income`, `expenses`, `net`.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/month-comparison': {
    tag: 'Reports',
    summary: 'Compare two months',
    request: monthComparisonQuerySchema,
    response: monthComparisonReportSchema,
  },
  'GET /v1/reports/month-comparison.csv': {
    tag: 'Reports',
    summary: 'Export the month comparison as CSV',
    description: 'Two tables in one file. After the line `# totals`, columns: `month`, `income`, `expenses`, `net`, `savingsRate`. After the line `# categories`, columns: `categoryKey`, `name`, `color`, `base`, `compare`, `delta`, `deltaPct`.',
    request: monthComparisonQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/sankey': {
    tag: 'Reports',
    summary: 'Report the cashflow Sankey diagram',
    request: reportsQuerySchema,
    response: sankeyReportSchema,
  },
  'GET /v1/reports/sankey.csv': {
    tag: 'Reports',
    summary: 'Export the Sankey report as CSV',
    description: 'Two tables in one file. After the line `# nodes`, columns: `id`, `label`, `kind`, `color`, `value`. After the line `# links`, columns: `source`, `target`, `value`.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/net-worth-history': {
    tag: 'Reports',
    summary: 'Report net worth history',
    description: 'One row per month: its last day known in full, else its last known in part. `isComplete` is false on a month that ends with something that could not be valued; such months are left out unless `includeIncomplete` is true. A month in which nothing is known has no row. `unknownTotals` names the totals of `breakdown` (`assets`, `liabilities`) of which nothing is known: each is sent as 0, which is not its value.',
    request: netWorthHistoryReportQuerySchema,
    response: netWorthHistoryReportSchema,
  },
  'GET /v1/reports/net-worth-history.csv': {
    tag: 'Reports',
    summary: 'Export net worth history as CSV',
    description: 'Columns: `date`, `netWorth`, `assets`, `liabilities`, `currency`, `isComplete`. One row per month. `isComplete` is `false` on a month that ends with something that could not be valued. The cell of a total of assets or of liabilities of which nothing is known is empty.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/budget-vs-actual': {
    tag: 'Reports',
    summary: 'Report budget versus actual',
    request: reportsQuerySchema,
    response: reportSchema,
  },
  'GET /v1/reports/budget-vs-actual.csv': {
    tag: 'Reports',
    summary: 'Export budget versus actual as CSV',
    description: 'Columns: `categoryKey`, `name`, `color`, `budgeted`, `actual`, `variance`, `percentUsed`.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },
  'GET /v1/reports/portfolio-performance': {
    tag: 'Reports',
    summary: 'Report portfolio performance',
    request: reportsQuerySchema,
    response: portfolioPerformanceReportSchema,
  },
  'GET /v1/reports/portfolio-performance.csv': {
    tag: 'Reports',
    summary: 'Export portfolio performance as CSV',
    description: 'Columns: `portfolioKey`, `name`, `currency`, `startValue`, `netContributions`, `change`, `changePercent`, `dividends`, `endValue`, `timeWeightedReturn`, `moneyWeightedReturn`, `moneyWeightedReturnAnnualized`, `missingSnapshotDays`, `isComplete`.',
    request: reportsQuerySchema,
    response: csvFileSchema,
    contentType: 'text/csv',
  },

  // ---------------------------------------------------------------------------
  // Rules
  // ---------------------------------------------------------------------------
  'GET /v1/rule': {
    tag: 'Rules',
    summary: 'List rules',
    response: listResponse('RuleList', 'rules', ruleSchema),
  },
  'GET /v1/rule/export': {
    tag: 'Rules',
    summary: 'Export rules as a portable JSON file',
    response: ruleExportSchema,
  },
  'GET /v1/rule/presets': {
    tag: 'Rules',
    summary: 'List locale rule presets',
    request: listRulePresetsRequestSchema,
    response: rulePresetListSchema,
  },
  'GET /v1/rule/presets/:code': {
    tag: 'Rules',
    summary: 'Show what a locale rule preset would add',
    request: rulePresetParamsRequestSchema,
    response: rulePresetPreviewSchema,
  },

  // ---------------------------------------------------------------------------
  // Tags
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // Expense groups
  // ---------------------------------------------------------------------------
  'GET /v1/expense-groups': {
    tag: 'Expense groups',
    summary: 'List expense groups',
    description: 'The household’s groups, newest first, with their members and the viewer’s balance per currency.',
    response: listResponse('ExpenseGroupList', 'groups', expenseGroupSchema),
  },
  'GET /v1/expense-groups/:groupId': {
    tag: 'Expense groups',
    summary: 'Get an expense group',
    request: expenseGroupRequestSchema,
    response: itemResponse('ExpenseGroupResponse', 'group', expenseGroupSchema),
  },
  'GET /v1/expense-groups/:groupId/balances': {
    tag: 'Expense groups',
    summary: 'Get who owes whom in a group',
    description: 'Per currency, never converted, from the shared expenses the viewer can see and every settlement, with the payments that would clear the balances. An expense on another member’s private account is left out.',
    request: expenseGroupRequestSchema,
    response: groupBalancesSchema,
  },
  'GET /v1/expense-groups/:groupId/shares': {
    tag: 'Expense groups',
    summary: 'List a group’s shared expenses',
    description: 'Each is a household transaction split by person, newest first. Sharing, changing and unsharing need a session: a token cannot write here.',
    request: expenseGroupRequestSchema,
    response: listResponse('GroupExpenseList', 'expenses', groupExpenseSchema),
  },
  'GET /v1/expense-groups/:groupId/shares/:transactionId': {
    tag: 'Expense groups',
    summary: 'Get how a transaction is shared',
    request: groupExpenseRequestSchema,
    response: itemResponse('GroupExpenseResponse', 'expense', groupExpenseSchema),
  },
  'GET /v1/expense-groups/:groupId/settlements': {
    tag: 'Expense groups',
    summary: 'List a group’s settlements',
    description: 'Who paid whom back, newest first. A linked transaction stops counting as income or spending for the linked amount.',
    request: expenseGroupRequestSchema,
    response: listResponse('GroupSettlementList', 'settlements', groupSettlementSchema),
  },
  'GET /v1/expense-groups/:groupId/settlements/suggestions': {
    tag: 'Expense groups',
    summary: 'Suggest the transaction behind a settlement',
    description: 'Money in when someone outside the household pays the household back, money out when the household pays someone; in the settlement’s currency, from the last 120 days or matching `search`, not a transfer, reimbursement, loan repayment or shared expense, with something left to link.',
    request: settlementSuggestionsRequestSchema,
    response: listResponse('SettlementSuggestionList', 'suggestions', settlementSuggestionSchema),
  },

  'GET /v1/tag': {
    tag: 'Tags',
    summary: 'List tags',
    response: listResponse('TagList', 'tags', tagSchema),
  },

  // ---------------------------------------------------------------------------
  // Financial markets
  // ---------------------------------------------------------------------------
  'GET /v1/financial-markets/watchlist': {
    tag: 'Financial markets',
    summary: 'Get the watchlist',
    response: watchlistSchema,
  },
  'GET /v1/financial-markets/ticker/search': {
    tag: 'Financial markets',
    summary: 'Search tickers',
    request: searchTickerRequestSchema,
    response: marketSchemas.searchTicker,
  },
  'GET /v1/financial-markets/ticker/known': {
    tag: 'Financial markets',
    summary: 'Look up a ticker this server has',
    description: 'The listings of a ticker among the assets on this server, without asking a market data provider, so that a person can confirm a typed ticker where tickers can\'t be searched. A ticker without an exchange also finds its listings with one (`AIR.PA` for `AIR`).',
    request: knownTickerRequestSchema,
    response: marketSchemas.knownTicker,
  },
  'GET /v1/financial-markets/ticker/:ticker/info': {
    tag: 'Financial markets',
    summary: 'Get company information',
    description: 'The name, listing and price of a symbol. The beta, employees, industry, sector and website come from the provider of company reports, and are `null` without one or while it does not answer. The `ceo`, `description` and `image` are always `null`.',
    request: getCompanyInfoRequestSchema,
    response: marketSchemas.companyInformation,
  },
  'GET /v1/financial-markets/ticker/:ticker/historical-price': {
    tag: 'Financial markets',
    summary: 'Get historical prices',
    description: 'The daily prices, in the order the provider gives them. `adjClose` is not an adjusted price: it is the dividend per share paid that day, sent only with `includeDividends`, and null otherwise.',
    request: getHistoricalPriceRequestSchema,
    response: marketSchemas.historicalPrice,
  },
  'GET /v1/financial-markets/ticker/:ticker/historical-dividend': {
    tag: 'Financial markets',
    summary: 'Get historical dividends',
    description: 'Dividends per share. `adjAmount` is the same figure as `amount`.',
    request: getHistoricalDividendRequestSchema,
    response: marketSchemas.historicalDividend,
  },
  'GET /v1/financial-markets/ticker/:ticker/financials': {
    tag: 'Financial markets',
    summary: 'Get financial statements',
    description: 'Revenue and net income per year. `grossProfit` and `operatingIncome` are null for now: no provider sends them.',
    request: getFinancialsRequestSchema,
    response: marketSchemas.financials,
  },
  'GET /v1/financial-markets/ticker/:ticker/earnings': {
    tag: 'Financial markets',
    summary: 'Get earnings',
    description: 'Earnings per share by quarter. `revenue` and `revenueEstimated` are null for now: no provider sends them.',
    request: getEarningsRequestSchema,
    response: marketSchemas.earnings,
  },
  'GET /v1/financial-markets/ticker/:ticker/quote': {
    tag: 'Financial markets',
    summary: 'Get a quote',
    description: 'The latest price, with the currency of the listing, null when that is unknown or ambiguous. `marketState` and `name` are null for now: no provider sends them.',
    request: getQuoteRequestSchema,
    response: marketSchemas.quote,
  },
  'GET /v1/financial-markets/ticker/:ticker/fundamentals': {
    tag: 'Financial markets',
    summary: 'Get fundamentals',
    description: 'Key figures from the provider of company reports. Amounts per share are in the unit the listing is quoted in, such as pence in London, while the market cap is in the currency itself, such as pounds. `source.asOf` is when the figures were fetched. Answers 404 with code `not_found` when this server has no such provider, or when it has no figures for the symbol.',
    request: getFundamentalsRequestSchema,
    response: marketSchemas.fundamentals,
  },
  'GET /v1/financial-markets/ticker/:ticker/news': {
    tag: 'Financial markets',
    summary: 'Get ticker news',
    description: 'Always answers 404 with code `not_found` for now: no market-data provider covers it.',
    request: getNewsRequestSchema,
    response: marketSchemas.news,
  },

  // ---------------------------------------------------------------------------
  // Config, currency, assistant
  // ---------------------------------------------------------------------------
  'GET /v1/configs': {
    tag: 'Config',
    summary: 'Get client configuration',
    response: configSchema,
  },
  'GET /v1/currency/rates': {
    tag: 'Currency',
    summary: 'List exchange-rate overrides',
    response: currencyRatesSchema,
  },
  'GET /v1/assistant/consent': {
    tag: 'Assistant',
    summary: 'Get assistant consent',
    response: assistantConsentSchema,
  },
  'GET /v1/assistant/audit-log': {
    tag: 'Assistant',
    summary: 'List assistant audit events',
    request: assistantAuditLogQuerySchema,
    response: listResponse('AssistantAuditEventList', 'events', assistantAuditEventSchema),
  },
  'GET /v1/assistant/proposals': {
    tag: 'Assistant',
    summary: 'List assistant proposals',
    description: 'Changes the in-app assistant or an MCP client (`mcp:propose`) drafted for the token\'s owner, newest first, each with a live before/after preview. `status` defaults to `pending`; a pending proposal past `expiresAt` (seven days) is not listed as pending. Applying or dismissing one is only possible in the app, signed in: no token scope reaches those routes. Answers 403 `feature_disabled` when the person turned AI off.',
    request: assistantProposalListQuerySchema,
    response: listResponse('AssistantProposalList', 'proposals', assistantProposalSchema),
  },
};
