/* eslint perfectionist/sort-objects: off */
// Must come before the validator import below: the market-data response schemas are created at
// module load and need `.openapi()` to exist.
import './zod-openapi';

import { ANALYTICS_IMPORT_FAILURE_REASONS, transactionImport } from '@wondermoney/shared';
import { z } from 'zod';

import { PortfolioCostBasisMethod } from '@app/constants/portfolio-cost-basis';
import { PRICE_PROVIDER_IDS } from '@config/market-data-providers';
import { AssistantAuditEventType } from '@entity/AssistantAuditLog';
import { AssistantChatRetentionMode } from '@entity/AssistantConsent';
import { BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { PortfolioImportAssetGroupSelectedAction, PortfolioImportAssetGroupStatus } from '@entity/PortfolioImportAssetGroup';
import { PortfolioImportRowStatus } from '@entity/PortfolioImportRow';
import { PortfolioImportSessionStatus, PortfolioImportSessionType } from '@entity/PortfolioImportSession';
import { BUDGET_VISIBILITIES } from '@service/budget/budget-visibility';
import { LoanAmortizationMethod, LoanPaymentFrequency, LoanRateType, LoanStatus, LoanType } from '@service/loan/loan-types';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';
import { portfolioImportDerivedValuesSchema, portfolioImportFixedValuesSchema } from '@service/portfolio/portfolio-csv-column-mapping.schema';
import { NON_TRADE_ROW_KINDS } from '@service/portfolio/portfolio-csv-column-mapping.utils';
import { RecurringAmountType, RecurringCadence, RecurringSeriesSource, RecurringSeriesStatus, RecurringSeriesType } from '@service/recurring/recurring-types';
import { RULE_EXPORT_FORMAT, RULE_EXPORT_VERSION } from '@service/rules/rule-export.schema';
import { LIST_OPERATORS, NUMBER_OPERATORS, TEXT_OPERATORS, UNCATEGORIZED } from '@service/rules/rule-schema';
import { Recurrency } from '@utils/budget';
import { oneTimeMonthSchema } from '@validators/budget';
import {
  companyInformationResponseSchema,
  earningsResponseSchema,
  financialsResponseSchema,
  fundamentalsResponseSchema,
  historicalDividendResponseSchema,
  historicalPriceResponseSchema,
  knownTickerResponseSchema,
  newsResponseSchema,
  quoteResponseSchema,
  searchTickerResponseSchema,
} from '@validators/financial-markets-dtos';

/**
 * Response schemas for the public API reference (`docs/openapi/wondermoney.json`).
 *
 * The API has no response validators: controllers build plain JSON. These schemas describe the
 * envelope and the fields a client can rely on. Every object is `passthrough()`, so a field the
 * server adds later does not make the published contract wrong; the reference documents what is
 * stable, not every column an entity happens to hold.
 *
 * Each schema carries a `refId`, so the generated document references it as a named component
 * (`#/components/schemas/Account`) instead of inlining the same shape on every operation.
 *
 * Keep them in step with the controllers when a response key changes: the generated spec is
 * committed, and the docs reference is built from it.
 */

const id = z.number().int();
const money = z.number();
const dateTime = z.string();
const date = z.string();

/** An object whose known fields are documented and whose other fields are allowed. */
const open = <T extends z.ZodRawShape>(name: string, shape: T) =>
  z.object(shape).passthrough().openapi(name);

const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();

export const tagSchema = open('Tag', {
  color: z.string(),
  name: z.string(),
  tagKey: id,
});

/** A category as `GET /v1/category` lists it: built-in (system) or the household's own. */
export const categorySchema = open('Category', {
  bgColor: z.string(),
  categoryKey: id,
  countsAsSpending: z.boolean().openapi({ description: 'The household\u2019s value: whether money out in this category counts as spending.' }),
  icon: nullableString,
  isSystemCategory: z.boolean(),
  name: z.string(),
  textColor: z.string(),
});

/** A top-level category with its children, as `GET /v1/category` answers it. */
export const categoryWithChildrenSchema = categorySchema.extend({
  childCategory: z.array(categorySchema),
}).openapi('CategoryWithChildren');

/** The category a create or an update answers. */
export const savedCategorySchema = open('SavedCategory', {
  bgColor: z.string(),
  categoryKey: id,
  countsAsSpending: z.boolean(),
  icon: nullableString.optional().openapi({ description: 'Absent when a category is created without one.' }),
  name: z.string(),
});

/** A category as `GET /v1/configs` lists it, without the household's "counts as spending". */
const configCategoryShape = {
  bgColor: z.string(),
  categoryKey: id,
  icon: nullableString,
  isSystemCategory: z.boolean(),
  name: z.string(),
  textColor: z.string(),
};
export const configCategorySchema = open('ConfigCategory', {
  ...configCategoryShape,
  childCategory: z.array(open('ConfigChildCategory', configCategoryShape)),
});

/** Whose money a row is, for reporting and the member filter: a member's key and name, both null for Shared. */
const attributionFields = {
  appuserKey: nullableNumber.openapi({ description: 'The member the money is attributed to; null for Shared (a joint account, or someone no longer in the household).' }),
  displayName: nullableString,
};

export const accountSchema = open('Account', {
  accountFinancialInstitutionKey: z
    .object({ displayName: nullableString, logoUrl: nullableString })
    .nullable(),
  accountKey: id,
  accountName: nullableString,
  accountOwnerAppuserKey: z.object({ currencyKey: z.object({ code: z.string() }) }),
  accountType: nullableString,
  appuserCurrencyAvailableBalance: nullableNumber,
  appuserCurrencyBalance: nullableNumber,
  attribution: z.object(attributionFields).openapi({ description: 'The account\u2019s attribution: its owner, or Shared when joint.' }),
  availableBalance: nullableNumber,
  balance: nullableNumber,
  balanceDerivedAt: nullableString.openapi({ description: 'When the balance was last derived from the transactions because the bank sent none; null while it is the bank\u2019s own figure. The bank last confirmed it at `refreshedAt`.' }),
  bankUnavailableSince: nullableString.openapi({ description: 'Since when the bank no longer gives access to this bank-linked account (closed there, or left out of the consent); null while it does. Cleared when the bank sends the account\u2019s transactions again.' }),
  closed: z.boolean().openapi({ description: 'A closed account: it keeps its history and takes no statement imports (409).' }),
  creditCard: z.object({
    creditLimit: nullableNumber,
    minimumPaymentPercent: nullableNumber.openapi({ description: 'The part of the statement balance that is the minimum payment, 0 to 100.' }),
    paymentDueDay: z.number().int().openapi({ description: 'Day of the month.' }),
    statementCloseDay: z.number().int().openapi({ description: 'Day of the month.' }),
  }).nullable().openapi({ description: 'The card settings; null for an account that is not a credit card.' }),
  csvImportFormat: z.enum(['bank', 'generic']),
  currencyKey: z.object({ code: z.string() }),
  expectedBalance: z.object({
    appuserCurrencyBalance: nullableNumber.openapi({ description: 'In the owner\u2019s currency; null when `appuserCurrencyBalance` or an entry has no rate.' }),
    balance: money.openapi({ description: 'The bank\u2019s `balance` plus the `amount` of every entry, in the account\u2019s currency.' }),
    entries: z.array(z.object({
      amount: money.openapi({ description: 'Signed, in the account\u2019s currency.' }),
      description: nullableString,
      merchantName: nullableString,
      transactionDate: dateTime,
      transactionKey: id,
    })).openapi({ description: 'The entries it counts, newest first.' }),
  }).nullable().openapi({ description: 'On a bank-connected account: the bank\u2019s balance plus the entries typed by hand that the bank has not sent yet, each for 7 days from its date by the calendar of `timezone`. Null when that is no different from `balance`. No other balance or total counts them.' }),
  fxRateDate: nullableString,
  fxStatus: z.string(),
  isJoint: z.boolean().openapi({ description: 'A joint account: its money is Shared in reports and the member filter.' }),
  isOwnedByViewer: z.boolean(),
  isPrivate: z.boolean(),
  myAccess: z.enum(['owner', 'write', 'read']),
  ownerAppuserKey: nullableNumber,
  ownerFirstName: nullableString,
  refreshedAt: nullableString,
  source: z.enum(['manual', 'open_banking']),
  syncStatus: z.object({
    hasOpenIncident: z.boolean(),
    lastError: z.object({ code: z.string(), occurredAt: dateTime }).nullable(),
    lastSyncedAt: nullableString,
    staleness: z.enum(['error', 'fresh', 'stale', 'very_stale']),
  }).nullable(),
});

/** Which accounts a total could not count, for want of a balance or an exchange rate. */
export const accountsCompletenessSchema = open('AccountsCompleteness', {
  currencyCode: z.string(),
  isComplete: z.boolean(),
  unconvertedAccounts: z.number().int().openapi({ description: 'Accounts left out of the total because they have no balance or no exchange rate into the reader\u2019s currency.' }),
  unconvertedCurrencies: z.array(z.string()),
});

/** `GET /v1/account`: the accounts the caller can see and their total in the caller's currency. */
export const accountListSchema = open('AccountList', {
  accounts: z.array(accountSchema),
  completeness: accountsCompletenessSchema,
  currencyCode: z.string().openapi({ description: 'The reader\u2019s currency code: the currency `totalBalance` is in.' }),
  totalBalance: nullableNumber.openapi({ description: 'The sum of the convertible accounts in `currencyCode`, matching today\u2019s point on `GET /v1/account/balance-series`; null when no account can be valued.' }),
});

/** `GET /v1/account/:accountId/shares`: who sees the account and who may change it. */
export const accountSharesSchema = open('AccountShares', {
  accountKey: id,
  canManage: z.boolean(),
  isPrivate: z.boolean(),
  members: z.array(
    z.object({
      access: z.enum(['owner', 'write', 'read', 'hidden']),
      appuserKey: id,
      firstName: nullableString,
      isAccountOwner: z.boolean(),
      lastName: nullableString,
      role: z.enum(['owner', 'admin', 'member', 'viewer']),
      share: z.enum(['read', 'write']).nullable(),
    }),
  ),
});

/** `GET /v1/account/:accountId/ownership`: each member's share of the account in per-member net worth. */
export const accountOwnershipSchema = open('AccountOwnership', {
  accountKey: id,
  canManage: z.boolean(),
  formerMembersPercent: z.number().openapi({ description: 'The part held by people no longer in the household, which counts as Shared.' }),
  isJoint: z.boolean(),
  isSplit: z.boolean().openapi({ description: 'False when the account has no shares: it is its owner\u2019s, or Shared when joint.' }),
  members: z.array(
    z.object({
      appuserKey: id,
      canSee: z.boolean(),
      displayName: z.string(),
      firstName: nullableString,
      isAccountOwner: z.boolean(),
      lastName: nullableString,
      percent: z.number().openapi({ description: 'The member\u2019s share, 0 to 100 with up to two decimals.' }),
      role: z.enum(['owner', 'admin', 'member', 'viewer']),
    }),
  ),
});

export const accountTypeSchema = open('AccountType', {
  accountTypeKey: id,
  description: z.string(),
});

export const currencySchema = open('Currency', {
  code: z.string(),
  currencyKey: id,
  description: nullableString.openapi({ description: 'The currency\u2019s English name.' }),
});

export const financialInstitutionSchema = open('FinancialInstitution', {
  accountFinancialInstitutionKey: id,
  displayName: nullableString,
  logoUrl: nullableString,
});

/** A category as a split line, and the transaction it belongs to, carry it. */
export const splitLineCategorySchema = open('SplitLineCategory', {
  bgColor: z.string(),
  categoryKey: id,
  icon: nullableString,
  isSystemCategory: z.boolean(),
  name: z.string(),
  parentCategory: z.object({ categoryKey: id }).nullable().openapi({ description: 'The parent category by its key; null for a top-level one.' }),
  textColor: z.string(),
});

/** One line of a split transaction. */
export const transactionSplitSchema = open('TransactionSplit', {
  amount: money.openapi({ description: 'Signed, in the transaction\u2019s settlement currency.' }),
  appuserAmount: nullableNumber.openapi({ description: 'The line\u2019s share of the transaction\u2019s amount in its owner\u2019s currency; null when that has none.' }),
  category: splitLineCategorySchema.nullable(),
  expenseGroupMember: z.object({ expenseGroupKey: id, expenseGroupMemberKey: id, isHouseholdMember: z.boolean(), name: z.string() }).nullable().openapi({ description: 'The person whose share this line is, for a transaction shared in an expense group.' }),
  notes: nullableString,
  position: z.number().int(),
  transactionSplitKey: id,
});

export const expenseGroupMemberSchema = open('ExpenseGroupMember', {
  expenseGroupMemberKey: id,
  name: z.string(),
  email: nullableString,
  appuserKey: nullableNumber.openapi({ description: 'The household member this person is; null for someone outside the household.' }),
  isHouseholdMember: z.boolean().openapi({ description: 'Whether their shares count in the household’s totals. A share of anyone else is money owed to the household and counts nowhere.' }),
  isYou: z.boolean(),
  position: z.number().int(),
});

export const expenseGroupSchema = open('ExpenseGroup', {
  expenseGroupKey: id,
  name: z.string(),
  currencyCode: z.string().openapi({ description: 'The default currency for settlements. Balances are kept per currency.' }),
  archived: z.boolean(),
  createdAt: dateTime,
  members: z.array(expenseGroupMemberSchema),
  yourBalances: z.array(z.object({ amount: money, currencyCode: z.string() })).openapi({ description: 'The viewer’s balance per currency: positive when they are owed. Empty when they are not in the group.' }),
});

export const groupTransactionSchema = open('GroupTransaction', {
  accountKey: nullableNumber,
  accountName: nullableString,
  currencyCode: nullableString,
  description: nullableString,
  merchantName: nullableString,
  settlementAmount: nullableNumber.openapi({ description: 'Signed, in `currencyCode`; the user’s edit when there is one.' }),
  transactionDate: dateTime.nullable(),
  transactionKey: id,
});

export const groupExpenseSchema = open('GroupExpense', {
  expenseGroupExpenseKey: id,
  expenseGroupKey: id,
  categoryKey: nullableNumber,
  currencyCode: nullableString,
  paidByMemberKey: id,
  splitMethod: z.enum(['equal', 'amounts', 'percentages']),
  shares: z.array(z.object({ amount: money, expenseGroupMemberKey: id })).openapi({ description: 'One per person, signed like the transaction (money out is negative); they add up to its amount. Each is a line of the transaction’s split.' }),
  transaction: groupTransactionSchema,
});

export const groupSettlementSchema = open('GroupSettlement', {
  expenseGroupSettlementKey: id,
  expenseGroupKey: id,
  fromMemberKey: id,
  toMemberKey: id,
  amount: money.openapi({ description: 'The recorded amount, in `currencyCode`.' }),
  appliedAmount: money.openapi({ description: 'The amount currently counted in the group balances, in `currencyCode`.' }),
  currencyCode: z.string(),
  settledOn: date,
  notes: nullableString,
  isLinked: z.boolean(),
  transaction: groupTransactionSchema.nullable().openapi({ description: 'The linked transaction, when the viewer may see it.' }),
  createdAt: dateTime,
});

export const groupBalancesSchema = open('GroupBalances', {
  expenseGroupKey: id,
  currencies: z.array(z.object({
    currencyCode: z.string(),
    members: z.array(z.object({
      memberKey: id,
      paid: money,
      share: money,
      settlementsPaid: money,
      settlementsReceived: money,
      balance: money.openapi({ description: 'Paid less share plus settlements paid less settlements received: positive when the group owes them. A currency’s balances add up to zero.' }),
    })),
    payments: z.array(z.object({ amount: money, fromMemberKey: id, toMemberKey: id })).openapi({ description: 'Payments that would clear every balance in this currency.' }),
  })),
});

export const settlementSuggestionSchema = groupTransactionSchema.extend({ remainingAmount: money }).openapi('SettlementSuggestion');

export const transactionMerchantSchema = open('TransactionMerchant', {
  transactionMerchantKey: id,
  name: z.string(),
  website: nullableString.openapi({ description: 'The merchant\u2019s https website, as the household set it.' }),
  logoUrl: nullableString.openapi({ description: 'An https image the household set for the merchant.' }),
  resolvedLogoUrl: nullableString.openapi({
    description:
      'The image to show: `logoUrl` when set, else this API\u2019s logo proxy for the website\u2019s domain when the instance configures `MERCHANT_LOGO_URL_TEMPLATE`, else null (show the initial).',
  }),
  transactionCount: z.number().int().optional(),
});

export const linkedTransactionSchema = open('LinkedTransaction', {
  accountKey: nullableNumber,
  accountName: nullableString,
  currencyCode: nullableString,
  description: nullableString,
  merchantName: nullableString,
  settlementAmount: nullableNumber.openapi({ description: 'Signed, in `currencyCode`; the user’s edit when there is one.' }),
  transactionDate: dateTime.nullable(),
  transactionKey: id,
});

export const reimbursementLinkSchema = open('ReimbursementLink', {
  amount: money.openapi({ description: 'The saved link amount, in `currencyCode` (the expense’s settlement currency).' }),
  appliedAmount: money.openapi({ description: 'The amount this link currently offsets on both sides, in `currencyCode`.' }),
  createdAt: dateTime,
  currencyCode: nullableString,
  expense: linkedTransactionSchema,
  expired: z.boolean().openapi({ description: 'Either transaction expired. The saved link can still be removed and its amount is excluded from totals.' }),
  reimbursement: linkedTransactionSchema,
  transactionReimbursementKey: id,
});

export const transactionReimbursementsSchema = open('TransactionReimbursements', {
  currencyCode: nullableString,
  linkedAmount: money.openapi({ description: 'The saved link amounts that reserve capacity on this transaction.' }),
  links: z.array(reimbursementLinkSchema),
  netAmount: money.openapi({ description: 'The absolute settlement amount after the applied reimbursement offsets.' }),
  remainingAmount: money.openapi({ description: 'The available amount after edits and bank corrections, less the saved `linkedAmount`, floored at zero.' }),
  role: z.enum(['expense', 'reimbursement']).nullable().openapi({ description: 'Money out is an expense, money in a reimbursement. Transfers and zero amounts have no role.' }),
});

export const reimbursementSuggestionSchema = linkedTransactionSchema.extend({
  reason: z.enum(['amount', 'merchant', 'search']),
  remainingAmount: money,
}).openapi('ReimbursementSuggestion');

const currencyCodeSchema = z.object({ code: z.string() });

/** A transaction's category as a list row carries it. */
export const transactionCategorySchema = open('TransactionCategory', {
  bgColor: z.string(),
  categoryKey: id,
  countsAsSpending: z.boolean().openapi({ description: 'The household\u2019s value, the parent\u2019s included.' }),
  icon: nullableString,
  isSystemCategory: z.boolean(),
  name: z.string(),
  parentCategory: id.optional().openapi({ description: 'The parent category\u2019s key; absent for a top-level category.' }),
  textColor: z.string(),
});

const transactionAttributionSchema = z
  .object({ ...attributionFields, overridden: z.boolean().openapi({ description: 'True when the transaction sets its own attribution ("Spent by"); false when it follows its account.' }) })
  .openapi('TransactionAttribution');

const transferDestinationSchema = z
  .object({ key: id, name: z.string().openapi({ description: 'The destination\u2019s name. An account stored with a blank name is named after its bank when it has one, and is otherwise an empty string.' }), type: z.enum(['account', 'portfolio', 'goal']) })
  .nullable()
  .openapi('TransferDestination', { description: 'Where an outgoing transfer went, when the person said so; null otherwise.' });

/** `GET /v1/account/transaction/:transactionId/transfer-preview`. */
export const transferPreviewSchema = open('TransferPreview', {
  amount: nullableNumber.optional().openapi({ description: 'With kind `manual`: the amount to suggest as received, in `currency`; null when no rate converts it.' }),
  currency: z.string().optional().openapi({ description: 'With kind `manual`: the destination\u2019s currency.' }),
  differentCurrency: z.boolean().optional().openapi({ description: 'With kind `manual`: whether the destination is in another currency than the amount sent.' }),
  kind: z.enum(['bank', 'manual', 'review', 'unavailable']).openapi({ description: '`manual`: an incoming entry can be added to the destination. `bank`: its bank sends the other side. `review`: the destination has deposits that could be the other side, for a person to look at. `unavailable`: neither.' }),
});

/** The `fxStatus` of a stored conversion into the owner's currency. */
const fxStatusSchema = z.enum(['exact', 'missing', 'provisional']);

/** The bank's transaction, beside one entered by hand it may be matched with. */
const matchTransactionSchema = z.object({
  bankTransactionDate: dateTime.nullable().openapi({ description: 'The bank\u2019s own date, while `transactionDate` is a date the person chose; null otherwise. A match keeps the typed date when it is at most 31 days from the bank\u2019s date and not in the future.' }),
  description: nullableString,
  merchantName: nullableString,
  pending: z.boolean().openapi({ description: 'The bank has not posted it yet.' }),
  settlementAmount: nullableNumber,
  settlementCurrencyKey: currencyCodeSchema.nullable(),
  transactionDate: dateTime.nullable(),
  transactionKey: id,
});

export const matchCandidatesSchema = z.object({ candidates: z.array(matchTransactionSchema) });

/**
 * One row of the transaction list (`GET /v1/account/transaction`, `GET /v1/account/{accountId}/transaction`).
 *
 * A manual account with no transaction yet shows as one opening-balance row, and one account's list
 * ends on one, holding what the account had before its oldest transaction. Its `transactionKey` is
 * the account's key negated, it has no `transactionTypeKey`, merchant or categorization, and
 * its `accountKey.accountFinancialInstitutionKey` is null rather than absent.
 */
export const transactionSchema = open('Transaction', {
  accountKey: z.object({
    accountFinancialInstitutionKey: z.object({ logoUrl: nullableString }).nullable().optional().openapi({ description: 'The bank\u2019s logo; absent for an account with no bank, null on an opening-balance row.' }),
    accountKey: id,
    accountName: nullableString,
    currencyKey: currencyCodeSchema,
  }),
  appuserCurrencyBalance: nullableNumber.openapi({ description: 'The running balance after this row, in its owner\u2019s currency.' }),
  appuserCurrencyKey: currencyCodeSchema.optional().openapi({ description: 'The owner\u2019s currency.' }),
  appuserSettlementAmount: nullableNumber.openapi({ description: 'The amount in its owner\u2019s currency; null when no rate converted it.' }),
  appuserTransactionCategories: z.array(transactionCategorySchema).openapi({ description: 'The category, as a list of at most one. A split row carries its largest line\u2019s; show `splits` instead.' }),
  attachmentCount: z.number().int(),
  attribution: transactionAttributionSchema,
  balance: nullableNumber.openapi({ description: 'The running balance after this row, in the account\u2019s currency; null for one in no balance (pending, or see `bankWait`).' }),
  bankSynced: z.boolean().openapi({ description: 'The bank sent it, so it cannot be deleted. On an opening-balance row, it was worked out from the bank\u2019s balance.' }),
  categorizationConfidence: z.enum(['high', 'low', 'medium', 'none']).nullable().optional(),
  categorizationReason: nullableString.optional(),
  bankMatchable: z.boolean().openapi({ description: 'Entered or imported on an account a bank feeds, so a person may match it with the bank\u2019s transaction.' }),
  bankTransactionDate: dateTime.nullable().openapi({ description: 'The bank\u2019s own date, while `transactionDate` is a date the person chose; null otherwise. The two can be the same day.' }),
  bankWait: z.enum(['in_balance', 'not_sent', 'upcoming', 'waiting']).nullable().openapi({ description: 'How an entry typed by hand on a bank-connected account stands with the bank\u2019s balance: `waiting` for the bank to send it and counted in the account\u2019s `expectedBalance`; `upcoming`, to be counted from its date on; `not_sent` within 7 days, so counted no more; or `in_balance`, as a person said. All but `in_balance` have a null `balance`. Null for every other transaction, an entry matched with the bank\u2019s copy included.' }),
  bankWaitAnswerable: z.boolean().openapi({ description: 'The caller may say whether the bank\u2019s balance already has the entry, or take that back.' }),
  dateEditable: z.boolean().openapi({ description: 'Entered by hand, so its date may be changed to any day.' }),
  description: nullableString,
  descriptionDirty: nullableString.openapi({ description: 'The description as the bank sent it.' }),
  editedSettlementAmount: nullableNumber.optional().openapi({ description: 'The person\u2019s edit of the amount, null when unedited.' }),
  uneditedSettlementAmount: nullableNumber.optional().openapi({ description: 'The settlement amount before the edit, when recorded.' }),
  fxRateDate: nullableString.openapi({ description: 'For a `provisional` conversion, the day (`YYYY-MM-DD`) of the old rate it used; null otherwise.' }),
  fxStatus: fxStatusSchema.nullable().openapi({ description: 'How `appuserSettlementAmount` was converted: `missing` has no converted amount (show the original), `provisional` used an old rate. Null for a legacy row.' }),
  hidden: z.boolean(),
  /** The installment a posted transaction pays: `installmentNumber` of `installmentCount`, shown as "3/12". */
  installment: z.object({ installmentCount: z.number().int(), installmentNumber: z.number().int(), installmentPlanKey: id }).nullable(),
  loanRepayment: z.object({
    feeAmount: money,
    interestAmount: money,
    loanKey: id,
    loanKeys: z.array(id),
    loanName: z.string().openapi({ description: 'The names of the loans that are yours. A loan is visible only to its owner, so for another member\'s loan this is a neutral label.' }),
    loanNameHidden: z.boolean().openapi({ description: 'True when none of the loans is yours, so `loanName` is a neutral label.' }),
    paused: z.boolean().openapi({ description: 'True while every repayment of the payment needs review: none reduces a loan, and the whole payment counts as spending.' }),
    principalAmount: money,
    spendingAmount: money.openapi({ description: 'The part that counts as spending: interest plus fees, or the whole payment while `paused` (0 when no exchange rate converts it; see `fxStatus`).' }),
  }).optional().openapi({ description: 'How the payment splits between the loans it repays; absent when it repays none.' }),
  notes: nullableString.optional().openapi({ description: 'The transaction note, as set by a member. Absent on an opening-balance row.' }),
  ownDateEditable: z.boolean().openapi({ description: 'The bank sent it, and a person may set a date of their own: at most 31 days from the bank\u2019s date and not in the future. `transactionDate: null` in an update goes back to the bank\u2019s date.' }),
  recurringSeries: z.object({
    amountType: z.enum(['fixed', 'variable']),
    displayName: z.string(),
    recurringSeriesKey: id,
    status: z.enum(['candidate', 'confirmed', 'dismissed', 'ended', 'paused']),
    type: z.enum(['bill', 'subscription']),
  }).nullable(),
  matchSuggestion: matchTransactionSchema.nullable().openapi({ description: 'On a transaction entered by hand: the bank\u2019s transaction that may be the same payment, for a caller who can change the account. The row is listed with `unreviewedOnly` until a person answers.' }),
  reimbursements: z.array(reimbursementLinkSchema),
  reviewed: z.boolean(),
  settlementAmount: nullableNumber.openapi({ description: 'Signed, in the settlement currency; the person\u2019s edit when there is one.' }),
  settlementCurrencyKey: currencyCodeSchema.optional(),
  splits: z.array(transactionSplitSchema).openapi({ description: 'The lines of a split transaction; empty when it is not split.' }),
  tags: z.array(tagSchema),
  transactionDate: dateTime.nullable(),
  transactionKey: id.openapi({ description: 'Negative on an opening-balance row: the account\u2019s key, negated.' }),
  transactionMerchantKey: transactionMerchantSchema.optional().openapi({ description: 'The merchant; absent without one.' }),
  transactionTypeKey: z.object({ name: z.string() }).optional().openapi({ description: 'The transaction type; absent on an opening-balance row.' }),
  transferDestination: transferDestinationSchema,
});

/** How complete a total in the reader's currency is: rows no rate converted are left out and counted. */
export const reportCompletenessSchema = open('ReportCompleteness', {
  currencyCode: z.string(),
  isComplete: z.boolean(),
  unconvertedCurrencies: z.array(z.string()).optional(),
  unconvertedTransactions: z.number().int(),
});

export const transactionPageSchema = open('TransactionPage', {
  completeness: reportCompletenessSchema.nullable().openapi({ description: 'The first page\u2019s; null on later pages.' }),
  hasMore: z.boolean(),
  limit: z.number().int(),
  moneyIn: nullableNumber,
  moneyOut: nullableNumber,
  nextCursor: nullableString,
  total: nullableNumber,
  totalAmount: nullableNumber,
  transactions: z.array(transactionSchema),
});

/**
 * The transaction `PATCH /v1/account/transaction/{transactionId}` answers: its own fields and its
 * category as the list shows it. It is not a whole list row: read the row from
 * `GET /v1/account/transaction` for its splits, tags and the rest.
 */
export const updatedTransactionSchema = open('UpdatedTransaction', {
  accountKey: z.object({ accountKey: id, accountName: nullableString }).optional(),
  appuserCurrencyBalance: nullableNumber,
  appuserCurrencyKey: currencyCodeSchema.optional(),
  appuserSettlementAmount: nullableNumber,
  appuserTransactionCategories: z.array(transactionCategorySchema).openapi({ description: 'The category, as a list of at most one, as `GET /v1/account/transaction` lists it.' }),
  attribution: transactionAttributionSchema,
  balance: nullableNumber,
  bankTransactionDate: dateTime.nullable().openapi({ description: 'The bank\u2019s own date, while `transactionDate` is a date the person chose; null otherwise. The two can be the same day.' }),
  description: nullableString,
  descriptionDirty: nullableString,
  hidden: z.boolean(),
  notes: nullableString,
  reviewed: z.boolean(),
  settlementAmount: nullableNumber,
  settlementCurrencyKey: currencyCodeSchema.optional(),
  statementDateOverride: dateTime.nullable(),
  transactionDate: dateTime.nullable(),
  transactionKey: id,
  transactionMerchantKey: transactionMerchantSchema.optional(),
  transactionTypeKey: z.object({ name: z.string() }).optional(),
  transferDestination: transferDestinationSchema,
});

/** The transaction `PUT /v1/account/transaction/{transactionId}/splits` answers: its amounts, category and lines. */
export const splitTransactionSchema = open('SplitTransaction', {
  appuserSettlementAmount: nullableNumber,
  appuserTransactionCategories: z.array(splitLineCategorySchema).openapi({ description: 'The largest line\u2019s category, as a list of at most one.' }),
  fxStatus: fxStatusSchema.nullable(),
  reviewed: z.boolean(),
  settlementAmount: nullableNumber.openapi({ description: 'The amount the lines add up to: the person\u2019s edit when there is one.' }),
  splits: z.array(transactionSplitSchema),
  transactionKey: id,
});

/** One of the newest rows `GET /v1/account/{accountId}/recent-transactions` answers, with no keys. */
export const recentTransactionSchema = open('RecentTransaction', {
  amount: nullableNumber.openapi({ description: 'Signed, in `currencyCode`; the person\u2019s edit when there is one.' }),
  category: z.object({ bgColor: nullableString, icon: nullableString, textColor: nullableString }).nullable().optional().openapi({ description: 'The category\u2019s icon and colours; null when uncategorized, absent on an opening-balance row.' }),
  currencyCode: nullableString,
  displayName: nullableString.openapi({ description: 'The merchant, else the cleaned description.' }),
  entryType: z.enum(['persisted_transaction', 'synthetic_initial_balance']).openapi({ description: '`synthetic_initial_balance` is the one row of a manual account with no transaction yet, carrying its balance.' }),
  occurredAt: dateTime.nullable(),
  transfer: z.boolean().optional().openapi({ description: 'One side of a transfer between two accounts; absent on an opening-balance row.' }),
});

const categorySpendingFields = {
  amount: money.openapi({ description: 'Money out, positive, in `currency`.' }),
  bgColor: z.string(),
  categoryKey: id.openapi({ description: '-1 for uncategorized spending.' }),
  currency: z.string().optional().openapi({ description: 'The reader\u2019s currency code.' }),
  icon: nullableString.optional(),
  isSystemCategory: z.boolean(),
  name: z.string(),
  numTransactions: z.number().int(),
  textColor: z.string(),
};

/** Spending per top-level category, each with its children's share. */
export const categorySpendingSchema = open('CategorySpending', {
  categorySpending: z.array(open('CategorySpendingEntry', {
    ...categorySpendingFields,
    childCategories: z.array(open('CategorySpendingChild', categorySpendingFields)),
  })).openapi({ description: 'Largest first, at most `limit`.' }),
  completeness: reportCompletenessSchema,
  totalSpending: money.openapi({ description: 'Money out over every category in the period, those past `limit` included, positive, in the reader\u2019s currency: the whole that a category\u2019s share is of.' }),
});

export const transactionHistoryEntrySchema = open('TransactionHistoryEntry', {
  actorAppuserKey: z.object({ appuserKey: id }).optional().openapi({ description: 'The member who made the change; absent for a system change.' }),
  actorType: z.string(),
  changes: z.record(z.string(), z.unknown()).nullable().openapi({ description: 'Each changed field as `{ from, to }`. A side that names an account the caller cannot see, or a transaction on one (`transferDestination`, `transferCounterpartKey`, `flaggedAgainstTransactionKey`), is null, and so is `transferExchangeRate` beside a hidden `transferCounterpartKey`.' }),
  createdAt: dateTime,
  eventType: z.string(),
  rules: z.array(z.object({ name: z.string(), ruleKey: id })).optional().openapi({ description: 'The rules that made the change, when a rule did and still exists by that key.' }),
  source: z.string(),
  transactionAuditLogKey: id,
});

export const transactionReviewSummarySchema = open('TransactionReviewSummary', {
  count: z.number().int().nonnegative().openapi({ description: 'Transactions awaiting review that the caller can change: the `total` of `GET /v1/account/transaction` with `unreviewedOnly=true`. Transfers are left out, and so are the rows of an account the caller may only view; a household viewer has none.' }),
  currency: z.string().openapi({ description: 'The reader’s base currency code, such as `EUR`.' }),
  totalAbs: z.number().openapi({ description: 'The sum of their absolute amounts in `currency`: a refund awaiting review adds to it like a payment. A transaction with no exchange rate is counted in `count` and left out of the sum.' }),
});

export const attachmentSchema = open('Attachment', {
  contentType: z.string(),
  createdAt: dateTime,
  fileName: z.string(),
  sizeBytes: z.number().int(),
  transactionAttachmentKey: id,
  url: z.string().openapi({ description: 'A short-lived link to view the file.' }),
});

/** One account's money in and out over the current period and the period of the same length before it. */
const accountMetricSchema = open('AccountMetric', {
  accountKey: id,
  accountName: nullableString.openapi({ description: 'Null when the account is stored with a blank name.' }),
  currencyCode: z.string(),
  inflowCurrentPeriod: z.number(),
  inflowDelta: z.number(),
  inflowDeltaPercentage: z.number(),
  inflowPastPeriod: z.number(),
  outflowCurrentPeriod: z.number(),
  outflowDelta: z.number(),
  outflowDeltaPercentage: z.number(),
  outflowPastPeriod: z.number(),
  transactionCountCurrentPeriod: z.number().int(),
  transactionCountDelta: z.number().int(),
  transactionCountDeltaPercentage: z.number(),
  transactionCountPastPeriod: z.number().int(),
  type: z.enum(['inflow', 'outflow']),
});

export const accountMetricsSchema = open('AccountMetrics', {
  completeness: reportCompletenessSchema,
  currencyCode: z.string().describe('The viewer’s reporting currency for all amounts in these metrics.'),
  metrics: z.array(accountMetricSchema),
});

const readinessOf = (...statuses: [string, ...string[]]) => z.object({ status: z.enum(statuses) });

export const metricsSchema = open('Metrics', {
  metrics: open('PortfolioMetrics', {
    annualYield: nullableNumber.openapi({ description: 'The money-weighted yearly return, as a percentage.' }),
    assetAllocation: z.record(z.string(), z.number()).openapi({ description: 'The percentage of each asset type, by its name.' }),
    currentValue: money,
    maxDrawdown: nullableNumber.openapi({ description: 'The largest fall from a peak, as a percentage.' }),
    readiness: z.object({
      allocation: readinessOf('ready'),
      holdings: readinessOf('ready'),
      performance: readinessOf('empty', 'insufficient_history', 'ready'),
      riskMetrics: readinessOf('insufficient_history', 'ready'),
    }).openapi({ description: 'What there is enough history to work out. The figures that need more are null.' }),
    riskLevel: z.enum(['High', 'Low', 'Medium']).nullable(),
    sharpeRatio: nullableNumber,
    totalReturn: z.number().openapi({ description: 'The gain on what the holdings cost, as a percentage.' }),
    totalReturnIncomplete: z.boolean().optional().describe('True when totalReturn covers only measurable positions because a holding has no value, no convertible cost, or is invalid.'),
    volatility: nullableNumber.openapi({ description: 'Yearly, as a percentage.' }),
  }),
});

export const cashflowSchema = open('Cashflow', {
  cashflow: z.array(open('CashflowPoint', {
    amount: money,
    date: dateTime.openapi({ description: 'Midnight UTC of the day, or of the month\u2019s first day when grouped by month.' }),
    expenses: money,
    income: money,
    savingsRate: nullableNumber.openapi({ description: '`income` less `expenses` as a part of `income` (0.25 is 25%); null without income.' }),
  })),
  completeness: reportCompletenessSchema,
  groupBy: z.enum(['day', 'month']),
});

/** A balance chart's line: one point per day, in the reader's currency, and the accounts it had to leave out. */
export const balanceSeriesSchema = open('BalanceSeries', {
  completeness: open('BalanceSeriesCompleteness', {
    currencyCode: z.string(),
    isComplete: z.boolean(),
    partialDays: z.boolean().openapi({ description: 'True when at least one incomplete account was still counted on some days (such as today) and only left out of days without a rate or converted amount.' }),
    unconvertedAccounts: z.number().int().openapi({ description: 'Accounts left out of at least one day because no exchange rate or converted amount was available.' }),
    unconvertedCurrencies: z.array(z.string()),
  }),
  currencyCode: z.string(),
  points: z.array(open('BalanceSeriesPoint', {
    balance: money.openapi({ description: 'The accounts\u2019 balances summed at the end of the day.' }),
    dailyAmount: money.openapi({ description: 'The day\u2019s booked amounts, each taken as positive.' }),
    date: date.openapi({ description: '`YYYY-MM-DD` on the caller\u2019s calendar.' }),
  })),
});

const forecastPointSchema = open('ForecastPoint', { balance: money, date });

const forecastSeriesSchema = open('ForecastSeries', {
  complete: z.boolean().openapi({ description: 'False when something expected could not be placed, for want of an amount or in another currency.' }),
  currency: z.string(),
  lowPoint: forecastPointSchema.nullable().openapi({ description: 'The day with the lowest balance.' }),
  openingBalance: nullableNumber.openapi({ description: 'The balance the line starts from; null when it is not known, and then there are no `points`.' }),
  points: z.array(forecastPointSchema).openapi({ description: 'One per day.' }),
  projected: z.array(open('ForecastRecurringPayment', {
    accountKey: nullableNumber.openapi({ description: 'Null for a recurring item with no account, which counts in the totals only.' }),
    amount: money.openapi({ description: 'The money out, as a positive figure.' }),
    currency: z.string(),
    date,
    name: z.string(),
    seriesKey: id.openapi({ description: 'The recurring item\u2019s `recurringSeriesKey`.' }),
  })).openapi({ description: 'The recurring payments the line counts.' }),
  projectedInstallments: z.array(open('ForecastInstallment', {
    accountKey: id,
    amount: money.openapi({ description: 'The money out, as a positive figure.' }),
    currency: z.string(),
    date,
    installmentCount: z.number().int(),
    installmentNumber: z.number().int(),
    installmentPlanKey: id,
    name: z.string(),
  })).openapi({ description: 'The credit-card installments the line counts.' }),
});

export const forecastSchema = open('Forecast', {
  accounts: z.array(forecastSeriesSchema.extend({ accountKey: id }).openapi('ForecastAccountSeries')),
  days: z.number().int(),
  from: date.openapi({ description: 'The first day.' }),
  total: forecastSeriesSchema.nullable().openapi({ description: 'The one total when everything is in one currency; null otherwise.' }),
  totals: z.array(forecastSeriesSchema).openapi({ description: 'One per currency, never converted.' }),
});

const creditCardStatementShape = {
  availableCredit: nullableNumber,
  balance: money,
  charges: money,
  dueDate: date,
  isCurrent: z.boolean(),
  payments: money,
  periodEnd: date,
  periodStart: date,
  status: z.enum(['closed', 'open', 'overdue', 'paid']),
};

export const creditCardStatementSchema = open('CreditCardStatement', creditCardStatementShape);

export const creditCardStatementDetailSchema = open('CreditCardStatementDetail', {
  ...creditCardStatementShape,
  transactions: z.array(open('CreditCardStatementTransaction', {
    amount: nullableNumber,
    description: nullableString,
    merchantName: nullableString,
    transactionDate: date.nullable(),
    transactionKey: id,
  })),
});

/** One card on Home: its open statement, the installments in it and what its closed statements still owe. */
export const creditCardSummarySchema = open('CreditCardSummary', {
  accountKey: id,
  accountName: nullableString,
  currency: z.string(),
  installments: open('CreditCardSummaryInstallments', {
    amount: money.openapi({ description: 'The installments scheduled in the open statement, paid or not, as a positive figure.' }),
    count: z.number().int(),
  }),
  openStatement: open('CreditCardOpenStatement', {
    balance: money.openapi({ description: 'What the statement owes so far: its charges less the payments allocated to it, each payment going to the oldest statement still owing.' }),
    charges: money,
    dueDate: date,
    payments: money.openapi({ description: 'Payments and refunds dated in the statement\u2019s period, wherever the allocation puts them.' }),
    periodEnd: date,
    periodStart: date,
  }),
  unpaid: open('CreditCardUnpaid', {
    balance: money.openapi({ description: 'What every closed statement still owes, summed, after payments are allocated oldest statement first.' }),
    dueDate: date.openapi({ description: 'The earliest due date among the closed statements still owing.' }),
    statementCount: z.number().int().openapi({ description: 'How many closed statements still owe something.' }),
    status: z.enum(['closed', 'overdue']).openapi({ description: '`overdue` once `dueDate` has passed.' }),
  }).nullable().openapi({ description: 'What the card\u2019s closed statements still owe; null when every one is paid.' }),
});

/** The days a budget month covers, which the budget's start day decides. */
const budgetPeriod = z.object({
  firstDay: z.string().describe('The month\'s first day, `YYYY-MM-DD`.'),
  lastDay: z.string().describe('The month\'s last day, `YYYY-MM-DD`.'),
}).describe('The days the budget month covers: with start day 25, month 11 runs from 25 October to 24 November.');

const periodStartDay = z.number().int().min(1).max(28)
  .describe('The day of the month a budget month starts on, 1 to 28. With 1 a budget month is its calendar month; with a later day it is named after the month it ends in.');

const budgetVisibility = z.enum(BUDGET_VISIBILITIES)
  .describe('`household`: shared with every member of the household. `personal`: the caller\'s own budget, which no other member sees, the household\'s owner and admins included (another member\'s personal budget is never returned).');

/** An account linked to a budget, by key and name. */
export const budgetAccountSchema = open('BudgetAccount', {
  accountKey: id,
  accountName: nullableString,
});

/** `GoalContributions` in `services/budget/budget-goals.service.ts`. */
const goalContributionsSchema = z.object({
  amount: money.describe('What the active savings goals are planned to receive in the month, in the budget\'s currency: each one\'s monthly target or, without one, what its deadline requires, at most what it was missing when the month began.'),
  unconvertedCurrencies: z.array(z.string()).describe('The currencies of the goals left out.'),
  unconvertedGoals: z.number().int().describe('How many goals are left out of `amount` because no exchange rate reaches the budget\'s currency.'),
});

export const budgetIncomeSchema = open('BudgetIncome', {
  amount: money.describe('The amount for the month. Count it once for a one-time payment and twelve times for recurring income in a full year.'),
  budgetTemplateIncomeKey: id,
  name: z.string(),
  oneTimeMonth: oneTimeMonthSchema.nullish().describe('Only this budget month (YYYYMM) receives the amount. Null or absent for recurring income.'),
  recurrency: z.enum(Recurrency).describe('The payment frequency for recurring income. Ignore for a one-time payment.'),
});

/** An income as a budget read lists it, with the key of its budget. */
const budgetTemplateIncomeSchema = budgetIncomeSchema.extend({ budgetKey: id }).openapi('BudgetTemplateIncome');

/** `BudgetSpendingCategory` in `services/budget/spending.ts`, less its planned amount, which a month and a year add up differently. */
const budgetCategoryRowShape = {
  category_amount: money.describe('What the category spent, net of refunds and never below 0, in the budget\'s currency.'),
  category_bg_color: z.string(),
  category_icon: nullableString,
  category_is_system_category: z.boolean().describe('Whether the category is built in, so its name is a key to translate.'),
  category_key: id.describe('The subcategory, or on a parent row the parent category.'),
  category_recurrency: z.enum(Recurrency).nullable().describe('The recurrence `category_budgeted_amount` is entered in; null on a parent row.'),
  category_text_color: z.string(),
  child_category_name: nullableString.describe('Null on a parent row.'),
  parent_category_key: id.nullable().describe('Null on a parent row, whose own key is `category_key`.'),
  parent_category_name: z.string(),
};

/** `BudgetCategoryWithRollover` in `services/budget/budget-rollover.service.ts`. */
const budgetMonthCategorySchema = open('BudgetMonthCategory', {
  ...budgetCategoryRowShape,
  category_adjustment: money.describe('The amount set for this month on top of the plan (a starting balance or a correction), negative when it takes out, 0 for none. Part of neither the plan nor `category_rolled_over`.'),
  category_available: money.describe('What the month may spend: the monthly plan plus `category_rolled_over` and `category_adjustment`.'),
  category_budgeted_amount: money.describe('The plan as entered, for one `category_recurrency`: 120 with `QUARTERLY` is 40 a month.'),
  category_rolled_over: money.describe('What rollover carries in from the month before, negative when it overspent; 0 without rollover.'),
  category_rollover_enabled: z.boolean().describe('Whether the category rolls over; on a parent row, whether any of its subcategories does.'),
  category_rollover_incomplete: z.boolean().describe('Whether `category_rolled_over` rests on a month with spending that could not be converted, which is left out.'),
});

const budgetYearCategorySchema = open('BudgetYearCategory', {
  ...budgetCategoryRowShape,
  category_adjustment: money.describe('The adjustments of the months covered, added up, 0 for none. Part of neither the plan nor `category_rolled_over`.'),
  category_available: money.describe('What the months covered may spend: their plans (as the monthly equivalents of `category_budgeted_amount`) plus `category_rolled_over` and `category_adjustment`.'),
  category_budgeted_amount: money.describe('The plans of the months covered, added up as entered: multiply by the times `category_recurrency` falls in a year and divide by 12 for what they plan (1440 with `QUARTERLY` is 480). A subcategory whose recurrence changed between those months has its monthly equivalents added up instead, with `MONTHLY`, and a parent row adds up its subcategories\' monthly equivalents.'),
  category_rolled_over: money.describe('What rollover carries from the year before into the first month covered, negative when it overspent; 0 without rollover. What the months of the year carry to each other is not added.'),
  category_rollover_enabled: z.boolean().describe('Whether the category rolls over in any of the months covered; on a parent row, whether any of its subcategories does.'),
  category_rollover_incomplete: z.boolean().describe('Whether `category_rolled_over` rests on a month with spending that could not be converted, which is left out.'),
});

const categoryRowsOf = 'One row per subcategory, and one per parent category, which adds up its subcategories\'.';

/** What a budget read answers for a month, a year or January to a month. */
const budgetTemplateShape = {
  accounts: z.array(budgetAccountSchema),
  budgetKey: id,
  currencyCode: z.string().describe('The currency of every amount.'),
  description: nullableString,
  incomes: z.array(budgetTemplateIncomeSchema),
  name: z.string(),
  visibility: budgetVisibility,
  year: z.number().int(),
};

const rolloverCarriesOverspend = z.boolean().describe('Whether rollover carries an overspend into the next month as well as a surplus.');
const rolloverComplete = z.boolean().describe('False when some `category_rolled_over` rests on spending that could not be converted.');

/** What a budget read answers for one month. */
const budgetMonthShape = {
  ...budgetTemplateShape,
  categories: z.array(budgetMonthCategorySchema).describe(categoryRowsOf),
  month: z.number().int(),
  period: budgetPeriod,
  periodStartDay,
  rolloverCarriesOverspend,
};

/** `goalCountingOf` in `services/budget/budget-goals.service.ts`. */
const goalCountingShape = {
  countsGoals: z.boolean()
    .describe('Whether the budget counts the household\'s goals: their planned monthly contributions come off its Left to plan (`goalContributions` of a month). One household budget at most does, and a personal one never.'),
  countsGoalsAutomatically: z.boolean()
    .describe('True when it counts them because it is the household\'s only household budget, so there is nothing to choose.'),
};

/** A budget as `GET /v1/budget` lists it. */
export const budgetListItemSchema = open('BudgetListItem', {
  budgetKey: id,
  budgetTemplates: z.array(z.object({ budgetTemplateCategoryKey: id })).describe('The budget\'s category rows, one per subcategory and month, by key.'),
  description: nullableString,
  name: z.string(),
  periodStartDay,
  visibility: budgetVisibility,
});

/** A budget's settings, as `GET /v1/budget/{budgetKey}` answers them. */
export const budgetSchema = open('Budget', {
  ...goalCountingShape,
  budgetKey: id,
  description: nullableString,
  name: z.string(),
  periodStartDay,
  rolloverCarriesOverspend,
  visibility: budgetVisibility,
});

/** A budget in the month today is in, as `GET /v1/budget/full` lists it. */
export const budgetCurrentMonthSchema = open('BudgetCurrentMonth', {
  ...budgetMonthShape,
  ...goalCountingShape,
  completeness: reportCompletenessSchema,
  rolloverComplete,
});

/** What `GET /v1/budget/{budgetKey}/{year}/{month}` answers. */
export const budgetMonthResponseSchema = open('BudgetMonthResponse', {
  budget: open('BudgetMonth', {
    ...budgetMonthShape,
    goalContributions: goalContributionsSchema.nullable()
      .describe('What the month\'s Left to plan takes off for goals: the budget\'s income less its planned categories less `amount`. Null in a month before the current one, and in a budget that doesn\'t count goals.'),
  }),
  completeness: reportCompletenessSchema,
  hasNextMonth: z.boolean().describe('Whether the budget has the month after this one.'),
  hasPreviousMonth: z.boolean().describe('Whether the budget has the month before this one.'),
  rolloverComplete,
});

/** What `GET /v1/budget/{budgetKey}/{year}` and `GET /v1/budget/{budgetKey}/{year}/until/{month}` answer. */
export const budgetYearResponseSchema = open('BudgetYearResponse', {
  budget: open('BudgetYear', {
    ...budgetTemplateShape,
    categories: z.array(budgetYearCategorySchema).describe(categoryRowsOf),
  }),
  completeness: reportCompletenessSchema,
  rolloverComplete: z.boolean().describe('False when some `category_rolled_over` rests on spending that could not be converted.'),
});

/** `BudgetForecast` in `services/budget/budget-forecast.service.ts`. */
export const budgetForecastSchema = open('BudgetForecast', {
  asOf: date.describe('The day the forecast was made on, `YYYY-MM-DD`: spending is actual up to it, projected after.'),
  basis: z.object({
    plannedIncome: z.array(z.object({ amount: money, name: z.string(), oneTimeMonth: oneTimeMonthSchema.optional() })).describe('Income in the forecast window. A one-time payment counts only in its named month.'),
    recurringItems: z.array(z.object({
      amount: money.describe('One payment, in the budget\'s currency.'),
      cadence: z.enum(RecurringCadence),
      categoryKey: id,
      currencyCode: z.string().describe('The currency of `originalAmount`.'),
      name: z.string(),
      originalAmount: money,
      recurringSeriesKey: id,
    })).describe('The recurring payments projected.'),
  }).describe('What the projected figures rest on.'),
  budgetKey: id,
  completeness: reportCompletenessSchema.extend({
    unconvertedRecurringItems: z.number().int().describe('How many recurring payments are left out because no exchange rate reaches the budget\'s currency.'),
  }).openapi('BudgetForecastCompleteness'),
  currencyCode: z.string(),
  months: z.array(open('BudgetForecastMonth', {
    adjustment: money.describe('The adjustments set for the month, added up. One that adds money is not expected to be spent: what is left of it is in the next month\'s `carriedIn`.'),
    available: money.describe('What the month may spend: `budgeted` plus `carriedIn` plus `adjustment`. It can be more than `expectedSpend`: money set aside stays in its category until it is used.'),
    budgeted: money,
    carriedIn: money.describe('What rollover carries in. After the current month, what the month before is expected to leave, such as a starting balance not used yet, or to overspend (negative) when the budget carries an overspend.'),
    complete: z.boolean().describe('False when something behind the month could not be converted.'),
    expectedSpend: money.describe('What each category is expected to spend, added up: the lower of its plan and its available amount, or what it has spent plus its upcoming recurring payments where that is more.'),
    goals: money.describe('What the budget counts for goals, 0 when it counts none.'),
    income: money,
    kind: z.enum(['current', 'future']),
    month: z.number().int(),
    net: money.describe('`income` less `expectedSpend` less `goals`.'),
    projectedSpend: money.describe('What recurring payments are expected to take in the rest of the month.'),
    recurring: z.array(z.object({ amount: money, categoryKey: id, date: date.describe('`YYYY-MM-DD`.'), name: z.string(), recurringSeriesKey: id })).describe('The payments behind `projectedSpend`.'),
    spent: nullableNumber.describe('What the current month has spent so far; null in a future month.'),
    year: z.number().int(),
  })).describe('The current month first.'),
});

const budgetSuggestionSchema = open('BudgetSuggestion', {
  average: money.describe('Mean spending per complete budget month.'),
  categoryKey: id,
  categoryName: z.string(),
  hasEnoughData: z.boolean().describe('Whether the category had spending in at least two complete months.'),
  isSystemCategory: z.boolean().describe('Whether the category is built in, so its name is a key to translate. False for one the household made, which is shown as written.'),
  median: money.describe('Median spending per complete budget month.'),
  monthsWithData: z.number().int(),
  suggested: money.nullable().describe('Monthly limit rounded up to a multiple of five, or null when there is too little data or the median is zero.'),
});

export const budgetSuggestionListSchema = open('BudgetSuggestionList', {
  categories: z.array(budgetSuggestionSchema),
  currencyCode: z.string(),
  months: z.union([z.literal(3), z.literal(6), z.literal(12)]).describe('Number of complete budget months in the spending window.'),
  targetMonth: z.object({ month: z.number().int(), year: z.number().int() }),
});

export const budgetCreatedSchema = open('BudgetCreated', {
  firstBudget: z.boolean().describe('Whether this is the first budget this member created in the household.'),
  budgetKey: id.describe('The new budget. Read it with `GET /v1/budget/{budgetKey}`.'),
});

const goalStatusSchema = z.enum(['active', 'archived', 'completed', 'paused']);
const goalTypeSchema = z.enum(['debt_paydown', 'save_up']);

/** A goal as `GET /v1/goals` and `GET /v1/goals/{goalKey}` answer it. */
export const goalSchema = open('Goal', {
  accountLinks: z.array(z.object({ accountKey: z.object({ accountKey: id, accountName: nullableString }), goalAccountLinkKey: id })).openapi({ description: 'The accounts linked to the goal, for display: a link reserves no balance.' }),
  annualInterestRateBps: nullableNumber.openapi({ description: 'A debt\u2019s annual interest rate in basis points (19.99% is 1999).' }),
  currencyCode: z.string(),
  currentBalance: nullableNumber.openapi({ description: 'A debt\u2019s outstanding balance, as the person last entered it.' }),
  description: nullableString,
  extraPayment: nullableNumber.openapi({ description: 'A debt\u2019s extra monthly payment on top of the minimum.' }),
  goalKey: id,
  loanKey: nullableNumber.openapi({ description: 'The loan a debt goal follows, if any.' }),
  minimumPayment: nullableNumber,
  monthlyContributionTarget: nullableNumber,
  name: z.string(),
  priority: z.number().int().openapi({ description: '0 (low) to 2 (high).' }),
  status: goalStatusSchema,
  targetAmount: money.openapi({ description: 'For a debt, the balance to pay off.' }),
  targetDate: dateTime.nullable(),
  type: goalTypeSchema,
});

/** Where a goal stands: its money, its progress, and for a debt its payoff projection. */
export const goalSummarySchema = open('GoalSummary', {
  assignedThisMonth: money,
  availableAmount: money.openapi({ description: 'The money the goal holds now.' }),
  debtProjection: z.object({
    currentBalance: money,
    monthlyPayment: money,
    months: nullableNumber.openapi({ description: 'Months to pay it off; null when the payment never does.' }),
    originalBalance: money,
    paidOffAmount: money,
    payoffDate: date.nullable(),
    paysOff: z.boolean(),
    progressPercentage: z.number(),
    totalInterest: money,
  }).optional().openapi({ description: 'A debt goal\u2019s payoff projection; absent for a savings goal.' }),
  fundedHistorically: money,
  monthlyShortfall: nullableNumber,
  progressPercentage: z.number(),
  remainingToTarget: money,
  requiredMonthlyContribution: nullableNumber.openapi({ description: 'The monthly target, else what was missing when this month began, over the months left to the target date, rounded up to the smallest amount of the currency; null with neither.' }),
  spentAmount: money,
  status: z.enum(['behind', 'funded', 'on_track', 'paused']).openapi({ description: '`behind` when something is missing this month, or when a debt\u2019s monthly payment never pays it off (`debtProjection.paysOff` is false).' }),
});

/** A goal in `GET /v1/goals`, with its summary. */
export const goalWithSummarySchema = goalSchema.extend({ summary: goalSummarySchema }).openapi('GoalWithSummary');

/** A goal with where it stands, as `GET /v1/goals/{goalKey}` answers it; assigning money and moving it out answer it too. */
export const goalDetailSchema = z.object({ goal: goalSchema, summary: goalSummarySchema }).passthrough().openapi('GoalDetail');

/** Money a goal paid toward a transaction. */
export const goalFundingSchema = open('GoalFunding', {
  amount: money.openapi({ description: 'Positive, in `currencyCode`.' }),
  createdAt: dateTime,
  currencyCode: z.string().openapi({ description: 'The goal\u2019s currency.' }),
  goalKey: id,
  goalTransactionFundingKey: id,
  reversedAt: dateTime.nullable().openapi({ description: 'When the funding was undone; null while it stands.' }),
  transactionKey: id,
});

/** An account linked to a goal, as the goal’s `accountLinks` list it, with the goal’s key. */
export const goalAccountLinkSchema = open('GoalAccountLink', {
  accountKey: z.object({ accountKey: id, accountName: nullableString }),
  goalAccountLinkKey: id,
  goalKey: id,
});

/** One entry of a goal's activity. */
export const goalActivityEntrySchema = open('GoalActivityEntry', {
  amount: nullableNumber.openapi({ description: 'Positive; null for an entry that moves no money.' }),
  appuserKey: id.openapi({ description: 'The member the entry is recorded for.' }),
  categoryKey: nullableNumber,
  createdAt: dateTime,
  createdByAppuserKey: nullableNumber.openapi({ description: 'The member who made the change, when recorded.' }),
  currencyCode: nullableString.openapi({ description: 'The currency of `amount`; null for an entry that moves no money.' }),
  destinationKey: nullableNumber,
  destinationType: nullableString,
  goalActivityKey: id,
  goalKey: id,
  goalTransactionFundingKey: nullableNumber.openapi({ description: 'On a `spent_from_goal` entry: the funding, for undoing it. Null once it is undone, and to a member who cannot change the account the payment was made from.' }),
  note: nullableString.openapi({ description: 'What the member wrote when they assigned the money or moved it out; null without one.' }),
  occurredAt: dateTime,
  sourceKey: nullableNumber,
  sourceType: nullableString,
  transactionExpired: z.boolean().openapi({ description: 'On a `spent_from_goal` entry: the transaction has since expired (the bank retracted it) while the goal still pays for it.' }),
  transactionKey: nullableNumber.openapi({ description: 'The transaction a `spent_from_goal` or `transaction_funding_reversed` entry is about.' }),
  type: z.enum(['archived', 'assigned', 'completed', 'goal_created', 'goal_updated', 'manual_adjustment', 'moved_in', 'moved_out', 'paused', 'resumed', 'spent_from_goal', 'transaction_funding_reversed']),
});

export const goalActivitySchema = open('GoalActivity', {
  activities: z.array(goalActivityEntrySchema).openapi({ description: 'Newest first.' }),
  limit: z.number().int(),
  offset: z.number().int(),
  total: z.number().int(),
});

const debtStrategyResultSchema = z.object({
  months: z.number().int(),
  order: z.array(id).openapi({ description: 'Goal keys, in the order the strategy pays them off.' }),
  perDebt: z.array(z.object({ id, months: nullableNumber, totalInterest: money })),
  totalInterest: money,
}).nullable().openapi('DebtStrategyResult');

/** Avalanche (highest rate first) against snowball (lowest balance first), over the active debt goals. */
export const debtStrategySchema = open('DebtStrategy', {
  avalanche: debtStrategyResultSchema,
  currencyCode: z.string().openapi({ description: 'The viewer currency used for balances, payments and interest.' }),
  debts: z.array(z.object({ annualInterestRateBps: z.number().int(), balance: money, id: id.openapi({ description: 'The goal\u2019s key.' }), minimumPayment: money, name: z.string() })).openapi({ description: 'The active debt goals with a balance and a minimum payment; both results are null without any.' }),
  extraBudget: money.openapi({ description: 'The debt goals\u2019 extra payments, added up and shared between them.' }),
  snowball: debtStrategyResultSchema,
  unconvertedCurrencies: z.array(z.string()).openapi({ description: 'Currencies without rates. Both strategies are null when any required rate is missing.' }),
});

const listOperator = z.enum(LIST_OPERATORS);
const textOperator = z.enum(TEXT_OPERATORS);

/** The conditions that name nothing of the household's, and so read the same in a rule and in the export. */
const conditionsByValue = [
  z.object({ field: z.literal('description'), operator: textOperator, source: z.enum(['cleaned', 'raw']).openapi({ description: '`cleaned` is the description the app shows; `raw` is the bank\u2019s own text.' }), value: z.string() }),
  z.object({ field: z.literal('merchant'), operator: textOperator, value: z.string() }),
  z.object({ field: z.literal('amount'), operator: z.enum(NUMBER_OPERATORS), value: money.openapi({ description: 'Compared without the amount\u2019s sign.' }) }),
  z.object({ field: z.literal('amount'), max: money, min: money, operator: z.literal('between') }),
  z.object({ field: z.literal('direction'), operator: z.literal('is'), value: z.enum(['in', 'out']) }),
  z.object({ field: z.literal('transactionType'), operator: listOperator, values: z.array(z.string()) }),
  z.object({ field: z.literal('currency'), operator: listOperator, values: z.array(z.string()) }),
] as const;

/** The actions that name nothing of the household's. */
const actionsByValue = [
  z.object({ type: z.enum(['set_description', 'set_notes']), value: z.string() }),
  z.object({ type: z.enum(['hide', 'mark_reviewed']) }),
] as const;

const ruleConditionSchema = z.union([
  ...conditionsByValue,
  z.object({ field: z.literal('account'), operator: listOperator, values: z.array(id) }),
  z.object({ field: z.literal('category'), operator: listOperator, values: z.array(z.union([id, z.literal(UNCATEGORIZED)])) }),
]).openapi('RuleCondition');

const ruleActionSchema = z.union([
  ...actionsByValue,
  z.object({ categoryId: id, type: z.literal('set_category') }),
  z.object({ merchantId: id.optional(), merchantName: z.string().optional(), type: z.literal('set_merchant') }).openapi({ description: 'With either `merchantId` or `merchantName`.' }),
  z.object({ tagIds: z.array(id), type: z.literal('add_tags') }),
]).openapi('RuleAction');

const exportedCategory = z.union([z.literal(UNCATEGORIZED), z.object({ system: z.string() }), z.object({ name: z.string() })])
  .openapi({ description: 'A built-in category by its key, such as `FOOD`, or one of the household\u2019s by its name.' });

const exportedConditionSchema = z.union([
  ...conditionsByValue,
  z.object({ field: z.literal('account'), operator: listOperator, values: z.array(z.string()) }),
  z.object({ field: z.literal('category'), operator: listOperator, values: z.array(exportedCategory) }),
]).openapi('ExportedRuleCondition');

const exportedActionSchema = z.union([
  ...actionsByValue,
  z.object({ category: exportedCategory, type: z.literal('set_category') }),
  z.object({ merchant: z.string(), type: z.literal('set_merchant') }),
  z.object({ tags: z.array(z.string()), type: z.literal('add_tags') }),
]).openapi('ExportedRuleAction');

const ruleConditionsResponse = z.array(ruleConditionSchema).openapi({ description: 'What a transaction must be for the rule to act on it. Accounts and categories are given by key.' });
const ruleActionsResponse = z.array(ruleActionSchema).openapi({ description: 'What the rule does to it. Categories, merchants and tags are given by key, or a merchant by name.' });
const ruleMatchResponse = z.enum(['all', 'any']).openapi({ description: 'Whether a transaction must meet every condition or any one of them.' });
const stopProcessing = z.boolean().openapi({ description: 'The rules after this one are not run on a transaction it acted on.' });

export const ruleSchema = open('Rule', {
  actions: ruleActionsResponse,
  active: z.boolean(),
  conditions: ruleConditionsResponse,
  createdAt: dateTime,
  match: ruleMatchResponse,
  name: z.string(),
  ownerAppuserKey: nullableNumber.openapi({ description: 'The member the rule acts for: it only touches transactions they can see.' }),
  position: z.number().int().openapi({ description: 'The rule\u2019s place in the order they run.' }),
  ruleKey: id,
  stopProcessing,
  updatedAt: dateTime,
});

const exportedRuleShape = {
  actions: z.array(exportedActionSchema),
  active: z.boolean(),
  conditions: z.array(exportedConditionSchema),
  match: ruleMatchResponse,
  name: z.string(),
  stopProcessing,
};

/** `GET /v1/rule/export`: the household's rules by the names of what they refer to, never by key. */
export const ruleExportSchema = open('RuleExport', {
  exportedAt: dateTime,
  format: z.literal(RULE_EXPORT_FORMAT),
  rules: z.array(open('ExportedRule', exportedRuleShape)),
  version: z.literal(RULE_EXPORT_VERSION),
});

/** A rule of a preset, in the export format. */
export const rulePresetRuleSchema = open('RulePresetRule', {
  ...exportedRuleShape,
  status: z.enum(['installed', 'new', 'unavailable']).openapi({ description: 'What installing would do with it: add it, skip it as already there, or skip it for want of its category.' }),
});

/**
 * A rule offered after the member's own repeated manual recategorization: the transaction update
 * responses carry it as `ruleSuggestion` (null when there is none). `rule` is ready for the rule
 * editor in the app; creating it or dismissing the suggestion is only possible signed in.
 */
export const ruleSuggestionSchema = open('RuleSuggestion', {
  category: z.object({
    categoryKey: id,
    isSystemCategory: z.boolean().optional().describe('Whether the category is built in, so its name is a key to translate. False for one the household made, which is shown as written.'),
    name: z.string(),
  }).passthrough(),
  fingerprint: z.string().describe('Identifies the suggestion: its pattern and category.'),
  kind: z.enum(['description', 'merchant']).describe('The pattern: the same merchant, or the same cleaned description prefix.'),
  matchCount: z.number().int().describe('Transactions the member moved this way within the window, this change included.'),
  rule: z.object({
    actions: z.array(z.record(z.string(), z.unknown())),
    conditions: z.array(z.record(z.string(), z.unknown())),
    match: z.enum(['all', 'any']),
    name: z.string(),
    stopProcessing: z.boolean(),
  }).passthrough(),
  windowDays: z.number().int(),
});

/** The household asset a loan finances, as the loan shows it. */
export const securedAssetSchema = open('LoanSecuredAsset', {
  key: id.describe('The asset\'s manualAssetKey.'),
  name: z.string(),
  value: nullableNumber.describe('Today\'s value in the asset\'s currency; null when it has none (archived).'),
  currency: z.string().describe('The asset\'s currency (ISO 4217).'),
});

export const loanSchema = open('Loan', {
  amortizationMethod: z.enum(LoanAmortizationMethod),
  annualInterestRateBps: nullableNumber.openapi({ description: 'The rate in force today, in basis points (350 is 3.5%).' }),
  currency: z.object({ code: z.string(), currencyKey: id }),
  firstPaymentDate: dateTime.nullable(),
  includeInNetWorth: z.boolean(),
  initialAnnualInterestRateBps: nullableNumber.openapi({ description: 'The rate before any rate change, in basis points.' }),
  loanKey: id,
  maturityDate: dateTime.nullable(),
  name: z.string(),
  nextPaymentDate: dateTime.nullable().openapi({ description: 'Null when nothing more is due or the payment day is not known.' }),
  notes: nullableString,
  openingBalanceDate: dateTime.openapi({ description: 'The day `openingPrincipalBalance` was owed.' }),
  openingPrincipalBalance: money,
  originalPrincipal: nullableNumber.openapi({ description: 'The amount first borrowed.' }),
  outstandingPrincipal: money.openapi({ description: 'The principal owed today, in the loan\u2019s currency.' }),
  paymentDayOfMonth: nullableNumber,
  paymentFrequency: z.enum(LoanPaymentFrequency),
  progressBasis: z.enum(['OPENING_BALANCE', 'ORIGINAL_PRINCIPAL']).openapi({ description: 'The amount `progressPercentage` is measured against.' }),
  progressPercentage: z.number().openapi({ description: 'How much of `progressBasis` is paid off, in percent.' }),
  providerName: nullableString,
  rateType: z.enum(LoanRateType),
  regularPaymentAmount: nullableNumber,
  remainingTermMonthsEstimated: nullableNumber.openapi({ description: 'Null without a rate or a regular payment, or when the payment never pays the loan off.' }),
  securedAsset: securedAssetSchema.nullable().describe('The asset the loan is secured against, or null. Presentation only: net worth is unchanged.'),
  status: z.enum(LoanStatus),
  termMonths: nullableNumber,
  type: z.enum(LoanType),
});

/** `GET /v1/loan/overview`: the viewer's active loans together, in their currency. */
export const loanOverviewSchema = open('LoanOverview', {
  currency: z.string(),
  interestFeesThisMonth: money,
  monthlyRepaymentTotal: money.openapi({ description: 'The loans\u2019 regular payments added up.' }),
  netWorthImpact: money.openapi({ description: 'What the loans that count in net worth take from it: zero or negative.' }),
  repaymentsNeedingReviewCount: z.number().int(),
  totalOutstandingDebt: money,
  unconvertedLoanCount: z.number().int().openapi({ description: 'Loans left out of every total because no rate converts them.' }),
});

export const loanProjectionSchema = open('LoanProjection', {
  aheadOrBehindMonths: nullableNumber.openapi({ description: 'Months the payoff is before (positive) or after (negative) the contract\u2019s end; null when the loan is never paid off.' }),
  contractInterest: money.openapi({ description: 'The interest left on the contract schedule.' }),
  contractMonths: z.number().int().openapi({ description: 'The payments left on the contract schedule.' }),
  interestSaved: money,
  months: nullableNumber.openapi({ description: 'Payments until the payoff.' }),
  monthsSaved: z.number().int(),
  payoffDate: date.nullable(),
  paysOff: z.boolean(),
  reason: z.literal('PAYMENT_BELOW_INTEREST').nullable().openapi({ description: 'Why the loan is never paid off.' }),
  series: z.array(open('LoanProjectionPoint', {
    baselineBalance: money.openapi({ description: 'Without the extra payment.' }),
    date: dateTime,
    month: z.number().int(),
    withExtraBalance: money,
  })),
  totalInterest: money,
});

export const loanScheduleSchema = open('LoanSchedule', {
  rows: z.array(open('LoanScheduleRow', {
    date: dateTime,
    endingBalance: money,
    interest: money,
    number: z.number().int().openapi({ description: 'The payment\u2019s place in the schedule, from 1.' }),
    paid: z.boolean().openapi({ description: 'A linked repayment falls in this payment\u2019s period.' }),
    payment: money,
    principal: money,
  })),
  totalInterest: money,
  totalPaid: money,
});

export const loanAdjustmentSchema = open('LoanAdjustment', {
  amount: money,
  effectiveDate: dateTime,
  loanAdjustmentKey: id,
  reason: nullableString,
  type: z.enum(['BALANCE_CORRECTION', 'CAPITALIZED_INTEREST', 'FEE', 'PRINCIPAL_DECREASE', 'PRINCIPAL_INCREASE', 'WRITE_OFF']),
});

export const loanRatePeriodSchema = open('LoanRatePeriod', {
  annualInterestRateBps: z.number().int(),
  effectiveDate: dateTime,
  loanRatePeriodKey: id,
});

export const loanRepaymentSchema = open('LoanRepayment', {
  allocationSource: z.enum(['AMORTIZATION_ESTIMATE', 'AUTO_MATCHED', 'MANUAL']),
  feeAmount: money,
  interestAmount: money,
  loanRepaymentLinkKey: id,
  maximumPaymentAmount: nullableNumber.describe('The bank-confirmed cap in the loan currency, or null when the bank did not record that currency.'),
  needsReview: z.boolean(),
  notes: nullableString,
  paymentDate: dateTime,
  principalAmount: money,
  totalPaymentAmount: money,
  transaction: z.object({
    description: nullableString,
    merchantName: z.string().optional(),
    settlementAmount: nullableNumber,
    transactionDate: dateTime.nullable(),
    transactionKey: id,
  }),
});

/** One of the viewer's loans secured against an asset. */
export const assetLinkedLoanSchema = open('ManualAssetLinkedLoan', {
  loanKey: id,
  name: z.string(),
  currency: z.string().describe('The loan\'s currency (ISO 4217).'),
  outstandingPrincipal: money.describe('Today\'s outstanding principal in the loan\'s currency.'),
  outstandingPrincipalInAssetCurrency: nullableNumber.describe('The same in the asset\'s currency at the latest rate; null when no rate exists.'),
});

export const valuationSchema = open('Valuation', {
  date,
  manualAssetValuationKey: id,
  note: nullableString,
  value: money.openapi({ description: 'In the asset\u2019s currency.' }),
});

export const manualAssetSchema = open('ManualAsset', {
  archived: z.boolean(),
  archivedAt: dateTime.nullable(),
  createdAt: dateTime,
  currency: z.string().openapi({ description: 'The code of the currency the asset is valued in.' }),
  currencyKey: id,
  growthRule: z.object({ annualRatePercent: z.number(), startDate: date.nullable() }).nullable().openapi({ description: 'How the value grows from a valuation on; null when it stays as recorded.' }),
  isOwner: z.boolean().openapi({ description: 'The caller owns the asset.' }),
  isPrivate: z.boolean(),
  kind: z.enum(ManualAssetKind).describe('A `crypto_wallet` is valued in USD by the daily sync of its public addresses, never by hand.'),
  lastValuation: valuationSchema.nullable().openapi({ description: 'The latest valuation recorded, before any growth.' }),
  manualAssetKey: id,
  name: z.string(),
  notes: nullableString,
  ownerAppuserKey: id,
  ownerFirstName: nullableString,
  purchaseDate: date.nullable(),
  purchasePrice: nullableNumber,
  updatedAt: dateTime,
  userCurrency: z.string().openapi({ description: 'The caller\u2019s currency code.' }),
  value: nullableNumber.openapi({ description: 'Today\u2019s value in `currency`; null for an archived asset.' }),
  valueInUserCurrency: nullableNumber.openapi({ description: '`value` in `userCurrency`; null when there is no value or no rate converts it.' }),
  linkedLoans: z.array(assetLinkedLoanSchema).describe('The viewer\'s loans secured against the asset. Loans are personal, so other members\' loans are not listed.'),
  linkedDebt: nullableNumber.describe('Their total outstanding principal in the asset\'s currency: 0 with none, null when a loan has no exchange rate.'),
  equity: nullableNumber.describe('Today\'s value less linkedDebt, in the asset\'s currency. Null when the asset has no value today or linkedDebt is null.'),
  unconvertedLoanCurrencies: z.array(z.string()).describe('Currencies of linked loans no rate converts into the asset\'s currency.'),
});

/** `GET /v1/manual-assets`: the assets the caller can see and what they are worth together. */
export const manualAssetListSchema = open('ManualAssetList', {
  assets: z.array(manualAssetSchema),
  summary: open('ManualAssetsSummary', {
    currencyCode: z.string().openapi({ description: 'The caller\u2019s currency: the one `totalValue` is in.' }),
    isComplete: z.boolean().openapi({ description: 'False when an asset is left out of `totalValue` because no rate converts it.' }),
    totalValue: money,
    unconvertedAssets: z.number().int(),
    unconvertedCurrencies: z.array(z.string()),
  }),
});

/** A coin or token one crypto wallet address holds, as the explorer last reported it. */
export const cryptoWalletTokenSchema = open('CryptoWalletToken', {
  cryptoWalletTokenKey: id,
  native: z.boolean().describe('The chain\'s own coin (BTC, ETH) rather than an ERC-20 token.'),
  contractAddress: nullableString.describe('The ERC-20 contract, lower-case; null for the native coin.'),
  symbol: z.string(),
  name: nullableString,
  quantity: z.string().describe('The balance in whole units, as an exact decimal string.'),
  tracked: z.boolean().describe('Ticked: counts towards the wallet\'s value. Detected tokens start unticked.'),
  priceMissing: z.boolean().describe('Ticked with a balance and no price at the last sync, so that day\'s value was not written.'),
});

/** One public address (or Bitcoin extended public key) of a crypto wallet and its last sync. */
export const cryptoWalletAddressSchema = open('CryptoWalletAddress', {
  cryptoWalletAddressKey: id,
  chain: z.enum(['bitcoin', 'ethereum']),
  kind: z.enum(['address', 'xpub']),
  address: z.string().describe('The public address, normalised (bech32 lower-case, Ethereum EIP-55 checksummed), or the xpub/ypub/zpub.'),
  label: nullableString,
  status: z.enum(['pending', 'ok', 'failed']),
  errorCode: z.enum(['timeout', 'rate_limited', 'unavailable', 'rejected', 'invalid_response', 'disabled']).nullable().describe('Why the last attempt failed; null unless status is failed.'),
  lastAttemptAt: nullableString,
  lastSyncedAt: nullableString.describe('The last successful read; the token balances are as of then.'),
  tokens: z.array(cryptoWalletTokenSchema),
});

/** A manual asset of kind `crypto_wallet`: its addresses, each with its tokens. */
export const cryptoWalletSchema = open('CryptoWallet', {
  addresses: z.array(cryptoWalletAddressSchema),
  lastSyncedAt: nullableString,
  unpricedSymbols: z.array(z.string()).describe('Ticked tokens with a balance and no price at the last sync.'),
});

/** `GET /v1/manual-assets/:manualAssetId`. */
export const manualAssetDetailSchema = open('ManualAssetResponse', {
  asset: manualAssetSchema,
  history: z.array(open('ManualAssetHistoryPoint', { date, value: money })).openapi({ description: 'The asset\u2019s value over time in its own currency, growth included.' }),
  valuations: z.array(valuationSchema),
  wallet: cryptoWalletSchema.nullable(),
});

const netWorthKind = z.enum(['accounts', 'loans', 'manualAssets', 'portfolios']);

export const netWorthSchema = open('NetWorth', {
  assets: z.object({
    accounts: money,
    manualAssets: money,
    portfolios: money.openapi({ description: 'Only the portfolios that add to the total (see `rows[].countedInAccountId`).' }),
  }),
  currencyCode: z.string(),
  isComplete: z.boolean().openapi({ description: 'False when something was left out because it could not be valued in `currencyCode`.' }),
  liabilities: z.object({ loans: money }),
  rows: z.array(open('NetWorthRow', {
    balance: money,
    countedInAccountId: id.optional().openapi({ description: 'A portfolio already inside this account\u2019s balance: it is shown as a breakdown and adds nothing to the totals.' }),
    id: id.optional().openapi({ description: 'The key of the account, loan, manual asset or portfolio.' }),
    name: z.string(),
    sharePercent: z.number().optional().openapi({ description: 'The share of the account that counts, when it is not all of it.' }),
    supportedCurrency: z.boolean().optional().openapi({ description: 'Portfolios only: false when part of it could not be valued, and `balance` leaves that part out.' }),
    type: netWorthKind,
  })),
  suggestPortfolioLink: z.boolean().openapi({ description: 'There is an investment account no portfolio is linked to and a portfolio with no account: ask whether they hold the same money.' }),
  totalNetWorth: money,
  unconvertedCurrencies: z.array(z.string()).openapi({ description: 'The currencies of the accounts, loans and manual assets left out for want of a rate.' }),
  unsupportedCurrencies: z.object({
    accounts: z.number().int(),
    loans: z.number().int(),
    manualAssets: z.number().int(),
    portfolios: z.number().int(),
  }).openapi({ description: 'How many of each kind are left out.' }),
});

export const netWorthHistoryPointSchema = open('NetWorthHistoryPoint', {
  accountsTotal: nullableNumber,
  date,
  isComplete: z.boolean().describe('False when something counted that day could not be valued; the totals then leave it out.'),
  loansTotal: nullableNumber,
  manualAssetsTotal: nullableNumber,
  portfoliosTotal: nullableNumber,
  totalNetWorth: nullableNumber,
  uncounted: z.array(netWorthKind).describe('The kinds with nothing to count that day: their total is 0 for want of items, not a value known to be 0.'),
});

export const netWorthHistorySchema = open('NetWorthHistory', {
  currencyCode: z.string(),
  granularity: z.literal('monthly'),
  points: z.array(netWorthHistoryPointSchema),
  readiness: z.enum(['empty', 'insufficient_history', 'ready']),
});

const portfolioAccountLinkSchema = open('PortfolioAccountLink', {
  accountKey: id,
  accountName: nullableString,
  mode: z.enum(PortfolioAccountBalanceMode).openapi({ description: '`includes_holdings` when the account\u2019s balance already counts what the portfolio holds.' }),
}).nullable().openapi({ description: 'The account the portfolio is kept in; null without one, or when the caller can\u2019t see it.' });

const portfolioShape = {
  accountLink: portfolioAccountLinkSchema,
  currencyKey: z.object({ code: z.string() }).openapi({ description: 'The portfolio\u2019s own currency.' }),
  description: nullableString.optional(),
  name: z.string(),
  portfolioKey: id,
};

/** One portfolio of `GET /v1/portfolio`. */
export const portfolioListItemSchema = open('PortfolioListItem', {
  ...portfolioShape,
  appuserCurrencyCode: z.string().openapi({ description: 'The caller\u2019s currency, which `balance` is in.' }),
  balance: money.openapi({ description: 'What the holdings are worth now; one with no current value adds nothing.' }),
  broker: open('PortfolioBroker', { displayName: z.string(), id, name: z.string() }).nullable().openapi({ description: 'The broker of the latest import; null without one.' }),
});

/** `GET /v1/portfolio/:portfolioId`. */
export const portfolioSchema = open('Portfolio', {
  ...portfolioShape,
  costBasisMethod: z.enum(PortfolioCostBasisMethod),
  excluded: z.boolean().openapi({ description: 'Whether the combined figures of all portfolios leave it out.' }),
  targetAllocation: z.record(z.string(), z.number()).nullable().optional().openapi({ description: 'The percentage aimed at for each asset class, by its name.' }),
});

const certificateDetailSchema = open('SavingsCertificateDetail', {
  currentRateBps: z.number().openapi({ description: 'The yearly rate of the current quarter for the first subscription, premium included, in basis points.' }),
  lots: z.array(open('SavingsCertificateLot', {
    accruedValue: money,
    principal: money,
    subscriptionDate: z.string(),
    taxExempt: z.boolean(),
    transactionKey: id,
    yearsHeld: z.number(),
  })),
  nextCapitalizationDate: z.string(),
  premiumTierBps: z.number().openapi({ description: 'The premium within `currentRateBps`.' }),
});

export const holdingSchema = open('Holding', {
  allocation: nullableNumber.openapi({ description: 'Its share of the value of the holdings listed, from 0 to 100; null without a current value.' }),
  averageBuyPrice: z.number().openapi({ description: 'For older clients: use `averageUnitCost`, which is null when the cost is unknown.' }),
  averageUnitCost: nullableNumber.optional().describe('All-in cost per open unit in the reader’s currency; null when unconverted trades make the cost unknown. Prefer over legacy averageBuyPrice.'),
  certificadoAforroDetail: certificateDetailSchema.optional().openapi({ description: 'On a savings certificate that WonderMoney values: each subscription and its interest.' }),
  completeness: reportCompletenessSchema.optional().describe('The buys held in the open position that no rate converts into the reader\u2019s currency, in which its cost is counted (each trade at its day\u2019s rate). When it is not whole, the unrealized gain is null and the average buy price reads as unknown. Absent from older servers.'),
  currency: z.string().openapi({ description: 'The reader\u2019s currency, which the amounts are in.' }),
  currentPrice: nullableNumber.openapi({ description: 'In `currency`, at the latest exchange rate.' }),
  currentPriceInAssetCurrency: nullableNumber.optional().openapi({ description: 'The same price in `financialAssetCurrencyCode`.' }),
  currentValue: nullableNumber,
  feeConversionIncomplete: z.boolean().optional().openapi({ description: 'Sent (true) only when a fee with no exchange rate was counted as zero.' }),
  financialAssetCurrencyCode: nullableString.optional(),
  financialAssetEsgScore: z.union([z.number(), z.string()]).nullable().optional(),
  financialAssetKey: id,
  financialAssetLogoUrl: nullableString.optional(),
  financialAssetName: z.string(),
  financialAssetSymbol: z.string(),
  financialAssetType: z.string(),
  gainsCompleteness: reportCompletenessSchema.optional().describe('Distinct unconverted trades across open cost and realized gains; a partially sold buy counts once.'),
  invalidReason: z.enum(['NEGATIVE_UNITS']).optional().openapi({ description: 'Sent with `isInvalid`: more was sold than was bought.' }),
  isInvalid: z.boolean().optional().openapi({ description: 'Sent (true) only for a holding whose trades don\u2019t add up. It has no price, value or gain, and its `quantity` is what is missing, below zero.' }),
  portfolioKey: id.optional(),
  portfolioName: z.string().optional(),
  priceStale: z.boolean().optional().describe('Sent (true) only when the market price is the last one stored, because the market-data provider no longer knows the symbol. Absent otherwise, and from older servers.'),
  quantity: z.number(),
  realizedCompleteness: reportCompletenessSchema.optional().describe('The trades the asset\u2019s sales\u2019 gains read that no rate converts into the reader\u2019s currency. When it is not whole, the realized gain is null. Absent from older servers.'),
  realizedGains: nullableNumber.optional().openapi({ description: 'What all the asset\u2019s sales gained; null for an invalid holding.' }),
  relatedTransactionKeys: z.array(id).optional().openapi({ description: 'Sent with `isInvalid`: the trades of the holding.' }),
  symbolUnrecognised: z.boolean().optional().describe('Sent (true) only when the market-data provider does not recognise the symbol and there is no price to show at all, market or manual: the price is missing, not pending. Absent otherwise, and from older servers.'),
  unrealizedGains: nullableNumber,
  unrealizedGainsPercentage: nullableNumber,
});

/** `GET /v1/portfolio/:portfolioId/holding/:financialAssetKey/lots`. */
export const holdingLotsSchema = open('HoldingLots', {
  averageUnitCost: nullableNumber.openapi({ description: 'All-in cost per open unit, fees included.' }),
  completeness: reportCompletenessSchema,
  costBasisMethod: z.enum(PortfolioCostBasisMethod),
  currencyCode: z.string(),
  lots: z.array(open('HoldingLot', {
    date: dateTime.openapi({ description: 'When it was bought; with the `AVERAGE` method, when the oldest open purchase was.' }),
    fees: nullableNumber,
    quantity: z.number().openapi({ description: 'What was bought, adjusted for stock splits since.' }),
    remainingQuantity: z.number(),
    status: z.enum(['CLOSED', 'OPEN']),
    transactionKey: nullableNumber.openapi({ description: 'The purchase; null with the `AVERAGE` method, which has a single lot.' }),
    unitCost: nullableNumber.openapi({ description: 'Without fees.' }),
  })),
  openCostBasis: nullableNumber,
  openQuantity: z.number(),
  realizedCostBasis: nullableNumber.openapi({ description: 'The cost of what was sold so far.' }),
});

/** `GET /v1/portfolio/:portfolioId/history-status`. */
export const portfolioHistoryStatusSchema = open('PortfolioHistoryStatus', {
  assetsPending: z.number().int(),
  assetsReady: z.number().int(),
  assetsTotal: z.number().int(),
  earliestRequiredDate: dateTime.nullable(),
  earliestSnapshotDate: dateTime.nullable(),
  latestSnapshotDate: dateTime.nullable(),
  status: z.enum(['partial', 'processing', 'ready', 'unavailable']).openapi({ description: '`processing` while past prices are being fetched, `unavailable` when they have not come in days, `partial` when the prices are there but not every day\u2019s value is.' }),
});

const priceSource = z.enum(['manual', 'market']);
/** The market-data provider of a market price; null for a manual price or one stored before sources were recorded. */
const priceProvider = z.enum(PRICE_PROVIDER_IDS).nullable();

export const assetPriceHistorySchema = open('AssetPriceHistory', {
  currency: nullableString,
  prices: z.array(open('AssetPricePoint', { date, price: z.number(), provider: priceProvider, source: priceSource })),
});

export const assetPriceOnDaySchema = open('AssetPriceOnDay', {
  currency: nullableString,
  date,
  override: open('AssetPriceOverride', { note: nullableString, price: z.number() }).nullable(),
  price: nullableNumber,
  provider: priceProvider,
  source: priceSource.nullable(),
});

const currencyReference = z.object({ code: z.string(), currencyKey: id });

const portfolioTransactionSchema = open('PortfolioTransaction', {
  appuserCurrencyExchangeRate: nullableNumber.optional(),
  appuserSettlementAmount: nullableNumber.optional().openapi({ description: '`settlementAmount` in the currency of the person who recorded it.' }),
  appuserUnitAmount: nullableNumber.optional(),
  feeAmount: nullableNumber.optional(),
  feeCurrencyKey: currencyReference.optional(),
  financialAssetKey: z.object({
    esgScore: nullableNumber.optional(),
    financialAssetKey: id,
    logoUrl: nullableString.optional(),
    name: nullableString.optional(),
    symbol: z.string(),
  }),
  financialBrokerKey: z.object({ financialBrokerKey: id, name: z.string() }).optional(),
  financialTransactionTypeKey: z.object({ financialTransactionTypeKey: id, name: z.string() }),
  notes: nullableString.optional(),
  originalAmount: nullableNumber.optional(),
  originalCurrencyKey: currencyReference.optional(),
  originalUnitAmount: nullableNumber.optional(),
  portfolioKey: z.object({ name: z.string(), portfolioKey: id }),
  quantity: z.number().openapi({ description: 'Below zero for a sale.' }),
  settlementAmount: money.openapi({ description: 'Below zero for a sale.' }),
  settlementCurrencyKey: currencyReference,
  settlementExchangeRate: nullableNumber.optional(),
  settlementUnitAmount: z.number(),
  transactionDate: dateTime,
  transactionKey: id,
});

const portfolioStockSplitSchema = open('PortfolioStockSplit', {
  denominator: z.number().optional(),
  editable: z.literal(false),
  financialAssetKey: z.object({
    esgScore: nullableNumber.optional(),
    financialAssetKey: id,
    logoUrl: nullableString.optional(),
    name: nullableString.optional(),
    symbol: z.string().optional(),
  }),
  id: z.string(),
  itemType: z.literal('STOCK_SPLIT'),
  numerator: z.number().optional(),
  portfolioKey: z.object({ name: z.string().optional(), portfolioKey: id }),
  splitRatio: z.number().optional(),
  transactionDate: dateTime,
});

export const portfolioTransactionPageSchema = open('PortfolioTransactionPage', {
  assets: z.array(open('PortfolioTransactionAsset', {
    financialAssetKey: id,
    symbol: z.string(),
    name: nullableString.optional(),
    logoUrl: nullableString.optional(),
    exchange: nullableString.optional(),
  })).optional().openapi({ description: 'Every asset ever traded in the requested portfolios, independent of filters; first page only.' }),
  nextCursor: nullableString.openapi({ description: 'Pass back as `cursor` for the next page; null on the last.' }),
  total: nullableNumber.openapi({ description: 'Rows across every page, stock splits included; the first page\u2019s, null on later pages.' }),
  transactions: z.array(z.union([portfolioTransactionSchema, portfolioStockSplitSchema])).openapi({ description: 'Trades, and the stock splits of the assets held. A split has an `itemType` and no `transactionKey`.' }),
});

const portfolioSummaryShape = {
  assetCount: z.number().int(),
  completeness: reportCompletenessSchema.optional().openapi({ description: 'With `include=completeness`: the trades no rate converts into `currency`, which the total gain leaves out.' }),
  currency: z.string().openapi({ description: 'The caller\u2019s currency, which every amount is in.' }),
  feeConversionIncompleteAssetKeys: z.array(id).optional().openapi({ description: 'With `include=feeConversion`: the assets with a fee counted as zero for want of a rate. Absent when there is none.' }),
  isComplete: z.boolean().optional().openapi({ description: 'With `include=completeness`: false when a holding has no current value or its cost misses a rate. Read the gains as unknown then.' }),
  lastUpdated: dateTime,
  periodLabel: z.string(),
  periodReturn: nullableNumber.openapi({ description: 'A percentage, without the money put in during the period; null when it can\u2019t be measured.' }),
  periodReturns: open('PortfolioPeriodReturns', {
    missingSnapshotDates: z.array(date).openapi({ description: 'The days with no value, which count with that of the day before.' }),
    moneyWeighted: nullableNumber.openapi({ description: 'A percentage, yearly when `moneyWeightedAnnualized`, else over the period.' }),
    moneyWeightedAnnualized: z.boolean(),
    timeWeighted: nullableNumber.openapi({ description: 'A percentage over the period.' }),
  }).optional().openapi({ description: 'With `include=periodReturns`.' }),
  realizedCompleteness: reportCompletenessSchema.optional().openapi({ description: 'With `include=completeness`: the part of `completeness` that `realizedGains` leaves out.' }),
  realizedGains: money,
  totalGainLoss: money,
  totalGainLossPercent: z.number(),
  totalValue: money,
  unrealizedCompleteness: reportCompletenessSchema.optional().openapi({ description: 'With `include=completeness`: the part of `completeness` that `unrealizedGains` leaves out.' }),
  unrealizedGains: money,
};

/** `GET /v1/portfolio/dashboard`: all the portfolios together. */
export const portfoliosDashboardSchema = open('PortfoliosDashboard', {
  portfolios: z.array(open('PortfoliosDashboardRow', {
    currency: z.string(),
    excluded: z.boolean().openapi({ description: 'Left out of every combined figure, so its `weight` is 0.' }),
    gainPercent: z.number(),
    isComplete: z.boolean().openapi({ description: 'False when a holding has no current value or its cost misses a rate. Read `gainPercent` as unknown then.' }),
    name: z.string(),
    portfolioKey: id,
    value: money,
    weight: z.number().openapi({ description: 'From 0 to 100.' }),
  })),
  summary: open('PortfoliosDashboardSummary', { ...portfolioSummaryShape, portfolioCount: z.number().int() }),
});

const performerSchema = z.object({ change: z.number(), ticker: z.string() }).nullable();

/** `GET /v1/portfolio/:portfolioId/dashboard`. */
export const portfolioDashboardSchema = open('PortfolioDashboard', {
  quickStats: open('PortfolioQuickStats', {
    bestPerformer: performerSchema,
    biggestPosition: z.object({ ticker: z.string(), weight: z.number() }).nullable(),
    holdingsCount: z.number().int(),
    worstPerformer: performerSchema,
  }),
  summary: open('PortfolioDashboardSummary', portfolioSummaryShape),
});

const valuePointSchema = open('PortfolioPerformancePoint', { date, value: z.number() });
const historyStatus = z.enum(['empty', 'insufficient_history', 'ready']);
const benchmarkStatus = z.enum(['missing_benchmark_data', 'ready', 'waiting_for_portfolio_history']);

export const performanceSchema = open('PortfolioPerformance', {
  benchmarkDataPoints: z.array(valuePointSchema).openapi({ description: 'The benchmark\u2019s closing prices.' }),
  benchmarkStatus,
  benchmarkSymbol: z.string(),
  completeness: open('PortfolioPerformanceCompleteness', {
    currencyCode: z.string().openapi({ description: 'The caller\u2019s currency, which the values are in.' }),
    incompleteDates: z.array(date),
    isComplete: z.boolean(),
  }).optional().openapi({ description: 'Absent only when a holding is invalid, which leaves the history empty.' }),
  dataPoints: z.array(open('PortfolioValuePoint', {
    date,
    netContribution: nullableNumber.optional().openapi({ description: 'Sent only for a day with a buy or a sale: the money put in, below zero when taken out; null when a trade has no rate.' }),
    value: money,
  })),
  minDataPointsForComparison: z.number().int(),
  normalizedBenchmarkDataPoints: z.array(valuePointSchema).openapi({ description: 'The benchmark\u2019s change since the first day, as a percentage.' }),
  normalizedDataPoints: z.array(valuePointSchema).openapi({ description: 'The cumulative time-weighted return of the period, as a percentage. A day it can\u2019t be measured for has no point.' }),
  period: z.string(),
  portfolioHistoryStatus: historyStatus,
  readiness: z.object({ benchmark: z.object({ status: benchmarkStatus }), performance: z.object({ status: historyStatus }) }),
});

const allocationItemSchema = open('PortfolioAllocationItem', {
  percentage: z.number().openapi({ description: 'From 0 to 100.' }),
  type: z.string().openapi({ description: 'The name of the group, or the symbol in `byAsset`.' }),
  value: money,
});

export const allocationSchema = open('PortfolioAllocation', {
  byAsset: z.array(allocationItemSchema),
  byAssetClass: z.array(allocationItemSchema),
  bySector: z.array(allocationItemSchema),
  byType: z.array(allocationItemSchema),
  driftRows: z.array(open('PortfolioAllocationDrift', {
    assetClass: z.string(),
    currentPct: z.number(),
    driftPts: z.number().openapi({ description: '`currentPct` minus `targetPct`.' }),
    targetPct: z.number(),
  })).optional().openapi({ description: 'For one portfolio with a target allocation.' }),
  guidanceText: nullableString.optional().openapi({ description: 'Sent with `driftRows`: the same in a sentence, in English; null when no class is well below its target.' }),
  unclassifiedHoldings: z.array(open('UnclassifiedHolding', { name: z.string(), value: money })),
});

const topMoverSchema = open('PortfolioTopMover', {
  change: z.number().openapi({ description: 'A percentage.' }),
  contribution: money.openapi({ description: 'In the caller\u2019s currency.' }),
  logoUrl: nullableString.optional(),
  name: z.string(),
  ticker: z.string(),
});

export const topMoversSchema = open('PortfolioTopMovers', {
  gainers: z.array(topMoverSchema),
  losers: z.array(topMoverSchema),
  period: z.string(),
});

export const portfolioCalendarSchema = open('PortfolioCalendar', {
  dividends: z.array(open('UpcomingDividend', {
    currency: z.string().optional(),
    date,
    declarationDate: z.string().optional(),
    paymentDate: z.string().optional(),
    period: z.string().optional(),
    recordDate: z.string().optional(),
    symbol: z.string(),
    unadjustedValue: z.number().optional(),
    value: z.number().openapi({ description: 'The amount for one share.' }),
  })).openapi({ description: 'Dividends announced for the holdings that could be checked, for the next 120 days, soonest first.' }),
  dividendsStatus: z.enum(['complete', 'partial', 'failed']).openapi({ description: '`complete`: `dividends` covers every holding, so an empty list means none is announced. That includes holdings the market data provider does not know, for which it has no dividends. `partial`: some holdings could not be checked. `failed`: none could be, so an empty list says nothing. A server with no source of dividends also answers `failed`.' }),
  earnings: z.array(z.record(z.string(), z.unknown())).openapi({ description: 'Always empty: no provider supplies the earnings calendar.' }),
});

export const dividendIncomeSchema = open('DividendIncome', {
  byAsset: z.array(open('DividendIncomeByAsset', { financialAssetKey: id, symbol: z.string(), totalDividends: money })),
  completeness: reportCompletenessSchema.openapi({ description: 'The dividends left out because no rate converts them.' }),
  totalDividends: money,
});

const realizedGainsTotalsShape = {
  costBasis: money,
  proceeds: money,
  realizedGain: money,
  sales: z.number().int(),
};

export const realizedGainsSchema = open('RealizedGains', {
  byAsset: z.array(open('RealizedGainsByAsset', { ...realizedGainsTotalsShape, financialAssetKey: id, financialAssetName: z.string(), quantity: z.number(), symbol: z.string() })),
  byYear: z.array(open('RealizedGainsByYear', { ...realizedGainsTotalsShape, year: z.number().int() })),
  closedPositions: z.array(open('ClosedPosition', {
    ...realizedGainsTotalsShape,
    financialAssetKey: id,
    financialAssetLogoUrl: nullableString,
    financialAssetName: z.string(),
    financialAssetType: z.string(),
    holdingPeriodStart: nullableString,
    lastSaleDate: dateTime,
    quantity: z.number(),
    symbol: z.string(),
  })),
  completeness: reportCompletenessSchema,
  currencyCode: z.string(),
  disposals: z.array(open('RealizedDisposal', {
    costBasis: nullableNumber.describe('Unknown for a sale left out of totals because a trade has no exchange rate; never a mixed-currency amount.'),
    currencyCode: nullableString,
    date: dateTime,
    feeConversionIncomplete: z.boolean().optional(),
    financialAssetKey: id,
    financialAssetName: z.string(),
    holdingPeriodStart: nullableString,
    portfolioKey: id,
    portfolioName: z.string(),
    proceeds: money,
    quantity: z.number(),
    realizedGain: nullableNumber,
    symbol: z.string(),
    transactionKey: id,
  })),
  feeConversionIncompleteAssetKeys: z.array(id).optional(),
  totals: open('RealizedGainsTotals', realizedGainsTotalsShape),
  year: z.number().int().nullable(),
});

/** What one asset's trades add up to, in the reader's currency; trades no rate converted are left out and counted. */
export const holdingTotalsSchema = open('HoldingTotals', {
  completeness: reportCompletenessSchema,
  currencyCode: z.string(),
  dividendsReceived: money,
  firstTransactionDate: nullableString,
  lastTransactionDate: nullableString,
  netInvested: money,
  totalBought: money,
  totalSold: money,
  transactionCount: z.number().int(),
});

const settledCharge = z.object({ amount: z.number(), date: z.iso.datetime() });

export const recurringSeriesSchema = open('RecurringSeries', {
  accountKey: z.object({ accountKey: id }).optional().openapi({ description: 'The account it is paid from; absent when it is not known.' }),
  amountType: z.enum(RecurringAmountType).openapi({ description: 'Whether each payment is about the same (`fixed`) or varies between `expectedAmountMin` and `expectedAmountMax`.' }),
  averageAmount: nullableNumber,
  cadence: z.enum(RecurringCadence),
  cadenceConfidence: z.number(),
  category: z.object({
    bgColor: z.string(),
    categoryKey: id,
    icon: nullableString,
    isSystemCategory: z.boolean(),
    name: z.string(),
    textColor: z.string(),
  }).optional(),
  chargeChange: z.object({ currency: z.string(), id: z.string(), latest: settledCharge, previous: settledCharge }).optional().openapi({ description: 'With `includeChargeChanges=true`: the last two payments, when the latest differs clearly from the one before.' }),
  confidenceScore: z.number().openapi({ description: 'How sure the detection is, 0 to 100.' }),
  currency: z.object({ code: z.string(), currencyKey: id }).optional(),
  displayName: z.string(),
  expectedAmount: nullableNumber.openapi({ description: 'What a payment takes, as a positive figure.' }),
  expectedAmountMax: nullableNumber,
  expectedAmountMin: nullableNumber,
  lastAmount: nullableNumber,
  lastSeenAt: dateTime.nullable(),
  nextExpectedAt: dateTime.nullable(),
  normalizedMerchantKey: z.string().openapi({ description: 'The merchant\u2019s name in the form the detection compares.' }),
  occurrenceCount: z.number().int(),
  recurringSeriesKey: id,
  source: z.enum(RecurringSeriesSource),
  status: z.enum(RecurringSeriesStatus),
  type: z.enum(RecurringSeriesType),
});

const recurringTotalsShape = {
  billMaxTotal: money,
  billMinTotal: money,
  fixedTotal: money,
  monthlyMaxTotal: money,
  monthlyMinTotal: money,
  monthlyTotal: money.openapi({ description: 'The same as `monthlyMaxTotal`.' }),
  subscriptionMaxTotal: money,
  subscriptionMinTotal: money,
  variableMaxTotal: money,
  variableMinTotal: money,
};

/** `GET /v1/recurring/summary`: what the confirmed items, and those detected with high confidence, take in a month. */
export const recurringSummarySchema = open('RecurringSummary', {
  ...recurringTotalsShape,
  currencyTotals: z.record(z.string(), open('RecurringCurrencyTotals', { ...recurringTotalsShape, count: z.number().int() })).openapi({ description: 'The same totals for each currency, by its code; `unknown` for items with none.' }),
  detectedIncludedCount: z.number().int().openapi({ description: 'How many items the totals count.' }),
  lastDetectedAt: dateTime.nullable(),
  needsReviewCount: z.number().int(),
});

export const recurringOccurrenceSchema = open('RecurringOccurrence', {
  currency: nullableString,
  date: dateTime,
  expectedAmount: nullableNumber.openapi({ description: 'As a positive figure; null when the item records no amount.' }),
  name: z.string(),
  seriesKey: id.openapi({ description: 'The item\u2019s `recurringSeriesKey`.' }),
  status: z.enum(['due', 'overdue', 'paid', 'projected']),
});

export const reportSchema = open('Report', {
  completeness: z.record(z.string(), z.unknown()).nullable().optional(),
  currencyCode: z.string().optional().openapi({ description: 'The currency every amount is in, sent by the net worth history and portfolio performance reports; the others name it in `completeness.currencyCode`.' }),
  data: z.unknown(),
  filters: z.record(z.string(), z.unknown()),
  generatedAt: dateTime,
  totals: z.record(z.string(), z.union([z.number(), z.boolean()]).nullable()).optional().openapi({ description: 'The period\'s totals, sent by the cash flow (`income`, `expenses`, `net`), spending by category (`totalAmount`), Sankey (`income`, `expenses`) and portfolio performance (every portfolio as one: `startValue`, `netContributions`, `change`, `changePercent`, `dividends`, `endValue`, each null when it is unknown, and `isComplete`) reports. Each is worked out from the amounts before rounding, so the rounded rows of `data` can add up to slightly more or less.' }),
});

const keyList = z.array(z.string()).optional();
const reportFiltersShape = {
  accountKeys: keyList,
  categoryKeys: keyList,
  currencyKey: z.string().optional(),
  fromDate: dateTime.optional(),
  includePending: z.boolean(),
  includeTransfers: z.boolean(),
  memberKeys: keyList,
  merchantKeys: keyList,
  tagKeys: keyList,
  timezone: z.string(),
  toDate: dateTime.optional(),
};
const reportFilters = open('ReportFilters', reportFiltersShape).openapi({ description: 'The filters the report was worked out with, defaults included.' });
const month = z.string().openapi({ description: '`YYYY-MM`.' });
const savingsRate = nullableNumber.openapi({ description: 'The share of income not spent, as a fraction; null without income.' });

const cashflowRowShape = { expenses: money, income: money, net: money };
const cashflowTotals = open('CashflowReportTotals', cashflowRowShape);

/** `GET /v1/reports/cashflow`. */
export const cashflowReportSchema = open('CashflowReport', {
  completeness: reportCompletenessSchema,
  data: z.array(open('CashflowReportRow', {
    ...cashflowRowShape,
    exactNet: money.openapi({ description: '`net` before rounding, to work out an average from.' }),
    month: dateTime.openapi({ description: 'The first day of the month, at 00:00 UTC.' }),
    savingsRate,
  })),
  filters: reportFilters,
  generatedAt: dateTime,
  totals: cashflowTotals.openapi({ description: 'Added up before rounding, so the rows can add up to slightly more or less.' }),
});

/** `GET /v1/reports/spending-by-category`. */
export const spendingByCategoryReportSchema = open('SpendingByCategoryReport', {
  completeness: reportCompletenessSchema,
  data: z.array(open('SpendingByCategoryRow', {
    categoryKey: z.string().openapi({ description: '`-1` for spending with no category.' }),
    color: z.string(),
    exactAmount: money.openapi({ description: '`totalAmount` before rounding, to add categories up from.' }),
    name: z.string(),
    parentKey: nullableString,
    percentOfTotal: z.number().openapi({ description: 'From 0 to 100.' }),
    totalAmount: money.openapi({ description: 'Without its subcategories, which have rows of their own.' }),
    transactionCount: z.number().int(),
  })),
  filters: reportFilters,
  generatedAt: dateTime,
  totals: z.object({ totalAmount: money }).openapi({ description: 'Added up before rounding, so the rows can add up to slightly more or less.' }),
});

const monthTotals = open('MonthComparisonTotals', { ...cashflowRowShape, month, savingsRate });

/** `GET /v1/reports/month-comparison`. */
export const monthComparisonReportSchema = open('MonthComparisonReport', {
  completeness: reportCompletenessSchema,
  data: z.object({
    base: monthTotals.openapi({ description: 'The month examined.' }),
    categories: z.array(open('MonthComparisonCategory', {
      base: money,
      categoryKey: z.string(),
      color: z.string(),
      compare: money,
      delta: money.openapi({ description: '`base` minus `compare`.' }),
      deltaPct: nullableNumber.openapi({ description: '`delta` as a percentage of `compare`; null when that is zero.' }),
      name: z.string(),
    })),
    compare: monthTotals.openapi({ description: 'The month it is compared against.' }),
  }),
  filters: open('MonthComparisonFilters', { ...reportFiltersShape, base: month, compare: month }),
  generatedAt: dateTime,
});

/** `GET /v1/reports/sankey`. */
export const sankeyReportSchema = open('SankeyReport', {
  completeness: reportCompletenessSchema,
  data: z.object({
    links: z.array(open('SankeyLink', {
      source: z.string().openapi({ description: 'The `id` of the node the money comes from.' }),
      target: z.string().openapi({ description: 'The `id` of the node it goes to.' }),
      value: money,
    })),
    nodes: z.array(open('SankeyNode', {
      color: z.string().optional(),
      id: z.string(),
      isSystemCategory: z.boolean().optional().openapi({ description: 'On a category\u2019s node: whether it is a built-in category, whose label is a key to translate.' }),
      kind: z.enum(['account', 'expense', 'income']),
      label: z.string(),
      value: money.optional(),
    })),
  }),
  filters: reportFilters,
  generatedAt: dateTime,
  totals: z.object({ expenses: money, income: money }),
});

/** `GET /v1/reports/net-worth-history`. */
export const netWorthHistoryReportSchema = open('NetWorthHistoryReport', {
  currencyCode: z.string(),
  data: z.array(open('NetWorthHistoryReportRow', {
    breakdown: z.object({ assets: money, liabilities: money }),
    date: dateTime.openapi({ description: 'The first day of the month, at 00:00 UTC.' }),
    isComplete: z.boolean(),
    netWorth: money,
    unknownTotals: z.array(z.enum(['assets', 'liabilities'])),
  })),
  filters: reportFilters,
  generatedAt: dateTime,
});

const portfolioPeriodShape = {
  change: nullableNumber.openapi({ description: '`endValue` minus `startValue` and `netContributions`: what the market did.' }),
  changePercent: nullableNumber.openapi({ description: '`change` as a percentage of `startValue` plus `netContributions`.' }),
  dividends: nullableNumber.openapi({ description: 'Paid in the period; not part of `change`.' }),
  endValue: nullableNumber,
  isComplete: z.boolean().openapi({ description: 'False when `endValue` leaves out a holding with no current price.' }),
  netContributions: nullableNumber.openapi({ description: 'Money put in minus money taken out.' }),
  startValue: nullableNumber,
};

/** `GET /v1/reports/portfolio-performance`. */
export const portfolioPerformanceReportSchema = open('PortfolioPerformanceReport', {
  currencyCode: z.string().openapi({ description: 'The currency of every amount.' }),
  data: z.array(open('PortfolioPerformanceReportRow', {
    ...portfolioPeriodShape,
    currency: z.string(),
    missingSnapshotDates: z.array(date).openapi({ description: 'Days with no recorded value, whose last known one is used.' }),
    moneyWeightedReturn: nullableNumber.openapi({ description: 'The investor\u2019s return, as a percentage.' }),
    moneyWeightedReturnAnnualized: z.boolean().openapi({ description: 'Whether `moneyWeightedReturn` is per year, as for a period of a year or more.' }),
    name: z.string(),
    portfolioKey: z.string(),
    timeWeightedReturn: nullableNumber.openapi({ description: 'The investments\u2019 return, as a percentage: money put in or taken out doesn\u2019t move it.' }),
  })),
  filters: reportFilters,
  generatedAt: dateTime,
  totals: open('PortfolioPerformanceReportTotals', portfolioPeriodShape).openapi({ description: 'Every portfolio as one. An amount that is unknown for one portfolio is null here.' }),
});

/** `GET /v1/reports/spending-vs-normal`. */
export const spendingVsNormalReportSchema = open('SpendingVsNormalReport', {
  completeness: reportCompletenessSchema,
  data: open('SpendingVsNormalData', {
    month,
    rows: z.array(open('SpendingVsNormalRow', {
      categoryKey: z.string(),
      name: z.string(),
      normal: nullableNumber.openapi({ description: 'The average of the same days of the three months before; null when there is nothing to compare with.' }),
      parentKey: nullableString,
      ratio: nullableNumber.openapi({ description: '`total` divided by `normal`.' }),
      total: money.openapi({ description: 'A category\u2019s row includes its subcategories, which have rows of their own too.' }),
    })),
  }),
  filters: open('SpendingVsNormalFilters', { ...reportFiltersShape, month }),
  generatedAt: dateTime,
});

export const configSchema = open('Config', {
  brokers: z.array(z.looseObject({ displayName: nullableString, financialBrokerKey: id, name: z.string() })),
  categories: z.array(configCategorySchema),
  currencies: z.array(currencySchema),
  fileStorage: z.boolean(),
  financialInstitutions: z.array(financialInstitutionSchema),
  financialTransactionTypes: z.array(z.looseObject({ financialTransactionTypeKey: id, name: z.string() })),
  transactionTypes: z.array(z.looseObject({ name: z.string(), transactionTypeKey: id })),
});

export const exchangeRateOverrideSchema = open('ExchangeRateOverride', {
  date: date.openapi({ description: 'The day the rate is for, as `YYYY-MM-DD`.' }),
  fromCurrency: z.string(),
  id,
  rate: z.number().openapi({ description: 'What one unit of `fromCurrency` is worth in `toCurrency`.' }),
  toCurrency: z.string(),
  updatedAt: dateTime,
});

export const currencyRatesSchema = open('CurrencyRates', {
  currency: z.string(),
  overrides: z.array(exchangeRateOverrideSchema),
});

export const operationSchema = open('Operation', {
  errorCode: nullableString,
  finishedAt: dateTime.nullable(),
  lastHeartbeatAt: dateTime.nullable(),
  operationId: z.string(),
  progress: z.record(z.string(), z.unknown()).nullable().openapi({ description: 'Counts that depend on the operation\u2019s `type`; null before the first.' }),
  queuedAt: dateTime.nullable(),
  resourceId: z.string().openapi({ description: 'What the operation works on, such as `account:12`.' }),
  retryable: z.boolean(),
  stage: nullableString,
  startedAt: dateTime.nullable(),
  status: z.enum(BackgroundOperationStatus).openapi({ description: 'It has ended when `succeeded`, `partial`, `needs_action`, `failed` or `stale`.' }),
  type: z.string(),
});

/** A write that started a background operation answers its id, to follow on `GET /v1/operations/{operationId}`. */
export const operationStartedSchema = open('OperationStarted', {
  operationId: z.string().describe('Follow it on `GET /v1/operations/{operationId}`.'),
});

export const assistantConsentSchema = open('AssistantConsent', {
  consent: z.object({
    assistantEnabled: z.boolean().openapi({ description: 'False until the person turns the assistant on.' }),
    chatRetentionMode: z.enum(AssistantChatRetentionMode),
    consentVersion: z.number().int(),
    disabledAt: dateTime.nullable(),
    enabledAt: dateTime.nullable(),
    launcherHidden: z.boolean(),
    providerDisclosureVersion: z.number().int(),
  }),
});

export const assistantAuditEventSchema = open('AssistantAuditEvent', {
  conversationId: z.string(),
  createdAt: dateTime,
  eventType: z.enum(AssistantAuditEventType),
  metadata: z.record(z.string(), z.unknown()).nullable().optional().openapi({ description: 'What the event was about, never the data itself: only `dataCategory`, `dateRange`, `denialReason`, `granularity`, `period`, `recordCount` and `status` can appear.' }),
  toolName: nullableString.openapi({ description: 'The tool called or refused; null for a finished reply.' }),
});

const proposalValue = z.union([z.string(), z.boolean(), z.null()]);

export const assistantProposalChangeSchema = open('AssistantProposalChange', {
  after: proposalValue.openapi({ description: 'The proposed value: a category name, `true` for reviewed, or the note (null clears it).' }),
  afterIsSystemCategory: z.boolean().optional().describe('For a category change: whether `after` is a built-in category, whose name is a key to translate. False for one the household made.'),
  before: proposalValue.openapi({ description: 'The current value, read when the response is built.' }),
  beforeIsSystemCategory: z.boolean().optional().describe('The same for `before`; absent when the transaction has no category.'),
  description: nullableString,
  field: z.enum(['category', 'note', 'reviewed']),
  transactionDate: nullableString,
  transactionId: id,
});

export const assistantProposalSchema = open('AssistantProposal', {
  changes: z.array(assistantProposalChangeSchema),
  createdAt: dateTime,
  decidedAt: nullableString,
  expiresAt: dateTime,
  failureReason: z.enum(['category_unavailable', 'transaction_unavailable']).nullable(),
  id,
  kind: z.enum(['categorize_transactions', 'mark_transactions_reviewed', 'update_transaction_note']),
  source: z.enum(['assistant', 'mcp']),
  status: z.enum(['pending', 'applied', 'rejected', 'expired', 'failed']),
  summary: z.string(),
  unavailableCount: z.number().int().openapi({ description: 'Transactions in the proposal the caller can no longer see; they are left out of `changes`.' }),
});

const importRowSchema = open('ImportRow', {
  decision: z.enum(transactionImport.IMPORT_DECISIONS).nullable(),
  error: nullableString.openapi({ description: 'Why the line could not be read, or the row not imported.' }),
  id,
  matchReason: z.enum(transactionImport.IMPORT_MATCH_REASONS).nullable().openapi({ description: 'Why the row is a duplicate or a possible one; null for any other row.' }),
  matchedTransaction: z.object({ amount: nullableNumber, date: dateTime.nullable(), description: nullableString, id }).nullable().openapi({ description: 'The transaction on the target account the row repeats, or likely repeats.' }),
  normalized: z.object({
    amount: money.openapi({ description: 'Signed: negative is money leaving the account.' }),
    categoryLabel: z.string().optional(),
    currency: z.string().optional().openapi({ description: 'Absent when it is the target account\u2019s.' }),
    date: dateTime,
    description: z.string(),
    merchant: z.string().optional(),
    sourceAccountLabel: z.string().optional(),
    transferAccountLabel: z.string().optional(),
  }).nullable().openapi({ description: 'The line as read; null when it could not be.' }),
  raw: z.record(z.string(), z.unknown()).openapi({ description: 'The line as the file has it, by the file\u2019s own columns.' }),
  sourceRow: z.number().int().openapi({ description: 'The line\u2019s number in the file, from 1.' }),
  status: z.enum(transactionImport.IMPORT_ROW_STATUSES),
  targetAccountId: nullableNumber,
});

export const importSessionSchema = open('ImportSession', {
  accountId: nullableNumber,
  accountMapping: z.record(z.string(), id).openapi({ description: 'The account each of the file\u2019s accounts goes to, by the file\u2019s label.' }),
  canCommit: z.boolean(),
  canRetry: z.boolean().openapi({ description: 'A read or commit that stopped can be started again.' }),
  categoryMapping: z.record(z.string(), id.nullable()).openapi({ description: 'The category each of the file\u2019s categories goes to, by the file\u2019s label; null for none.' }),
  committedAt: dateTime.nullable(),
  correlationId: nullableString.openapi({ description: 'The running job\u2019s id, to follow on `GET /v1/operations/{operationId}`.' }),
  counts: z.record(z.enum(transactionImport.IMPORT_ROW_STATUSES), z.number().int()).openapi({ description: 'How many rows have each status.' }),
  createdAt: dateTime,
  decisions: z.record(z.enum(transactionImport.IMPORT_DECISIONS), z.number().int()).openapi({ description: 'How many rows still to commit will import and how many will be skipped.' }),
  detailsDeletedAt: dateTime.nullable().openapi({ description: 'When the rows and file of a committed import were deleted; only `counts` is kept.' }),
  errorCode: nullableString,
  expiresAt: dateTime,
  fileName: nullableString,
  format: z.enum(transactionImport.IMPORT_FORMATS),
  id: z.string(),
  sourceAccounts: z.array(z.object({ currency: z.string().optional(), label: z.string(), rowCount: z.number().int(), suggestedAccountId: id.optional() })),
  sourceCategories: z.array(z.object({ group: z.string().optional(), label: z.string(), name: z.string(), rowCount: z.number().int(), suggestedCategoryId: id.optional() })),
  statementExtraction: z.object({
    pageCount: nullableNumber,
    pagesRead: z.number().int(),
    reconciliation: z.object({
      closingBalance: nullableNumber,
      currency: nullableString,
      difference: nullableNumber,
      openingBalance: nullableNumber,
      rowsTotal: nullableNumber,
      status: z.enum(['matched', 'mismatch', 'unavailable']),
      unavailableReason: z.literal('mixed_currencies').optional(),
    }).optional().openapi({ description: 'Whether the statement\u2019s rows add up to the change in its balances; absent until it is read.' }),
  }).nullable().openapi({ description: 'How far a PDF statement is read; null for other formats.' }),
  status: z.enum(transactionImport.IMPORT_SESSION_STATUSES),
  upload: z.object({ key: z.string(), url: z.string() }).nullable().openapi({ description: 'Where to send the file; given only when the import is started.' }),
  warnings: z.array(z.object({ code: z.string(), detail: z.string().optional(), sourceRow: z.number().int().optional() })),
});

/** `GET /v1/transaction-import-sessions/:importId`: the import and one page of its rows. */
export const importSessionResponseSchema = open('ImportSessionResponse', {
  rows: z.object({ items: z.array(importRowSchema), page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }),
  session: importSessionSchema,
});

const importPreviewRowSchema = open('ImportPreviewRow', {
  assetGroupId: id.optional(),
  failureReason: z.string().optional(),
  financialAssetId: id.optional(),
  id,
  internalTransactionId: nullableString,
  normalized: z.record(z.string(), z.unknown()).optional().openapi({ description: 'The row as read; absent when it could not be.' }),
  raw: z.record(z.string(), z.unknown()).openapi({ description: 'The row as the file has it, by the file\u2019s own columns.' }),
  rowNumber: z.number().int(),
  skipReason: nullableString,
  status: z.enum(PortfolioImportRowStatus),
});

const column = z.string().optional();

/** How a broker's file is read, as suggested or as the person confirmed it. */
const importColumnMappingSchema = open('ImportColumnMapping', {
  asOfDate: date.optional().openapi({ description: 'For a positions file, the day a row with no acquisition date is bought on.' }),
  columnMapping: z.object({
    assetName: column,
    brokerExchange: column,
    currency: column,
    externalTransactionId: column,
    feeAmount: column,
    isin: column,
    quantity: column,
    ticker: column,
    totalAmount: column,
    transactionDate: column,
    transactionType: column,
    unitPrice: column,
  }).optional().openapi({ description: 'The file\u2019s column for each field.' }),
  confidence: z.number().optional().openapi({ description: 'How sure a suggestion is, from 0 to 1.' }),
  confirmedAt: dateTime.optional(),
  derivedValues: z.object(portfolioImportDerivedValuesSchema.shape).optional().openapi({ description: 'What tells buys from sells when no column names them: the sign of the quantity or of the total.' }),
  fixedValues: z.object(portfolioImportFixedValuesSchema.shape).optional().openapi({ description: 'A currency or direction that every row has, in place of a column.' }),
  layout: z.object({
    dataStartRowIndex: z.number().int().optional(),
    footerMatchers: z.array(z.string()).optional(),
    footerRowCount: z.number().int().optional(),
    headerRowIndex: z.number().int().optional(),
  }).optional(),
  transformations: z.object({
    dateFormat: z.string().optional(),
    decimalSeparator: z.string().optional(),
    negativeAmountMeansBuy: z.boolean().optional(),
    quantitySignIndicatesDirection: z.boolean().optional(),
    thousandsSeparator: z.string().optional(),
  }).optional().openapi({ description: 'How the file writes dates, numbers and directions.' }),
});

/** `GET /v1/portfolio-import-sessions/:importSessionId`. */
export const importPreviewSchema = open('ImportPreview', {
  aiMappingAvailable: z.boolean().optional().openapi({ description: 'With status `needs_column_mapping`: whether the server can suggest the columns with AI.' }),
  assetGroups: z.array(open('ImportAssetGroup', {
    candidates: z.array(open('ImportAssetCandidate', {
      confidence: z.number(),
      currency: nullableString,
      exchange: nullableString,
      hasPriceHistory: z.boolean(),
      id,
      isRecommended: z.boolean().optional(),
      isin: nullableString,
      name: nullableString,
      provider: z.string(),
      rejectedReason: nullableString,
      symbol: nullableString,
    })).optional().openapi({ description: 'The assets it could be, most likely first; absent when there are none.' }),
    id,
    identity: z.object({ brokerAssetName: nullableString, brokerExchange: nullableString, brokerTicker: nullableString, currency: nullableString, isin: nullableString }).openapi({ description: 'The asset as the file names it.' }),
    recommendationReason: z.string().optional(),
    recommendedCandidateId: id.optional(),
    resolutionReason: nullableString,
    selectedAction: z.enum(PortfolioImportAssetGroupSelectedAction).nullable(),
    selectedFinancialAssetId: id.optional(),
    status: z.enum(PortfolioImportAssetGroupStatus),
  })).openapi({ description: 'The assets the file names, those to review first.' }),
  broker: z.object({ id, name: z.string() }).optional(),
  columnMapping: z.object({ confirmed: importColumnMappingSchema.optional(), suggestion: importColumnMappingSchema.optional(), warning: z.string().optional() }).optional(),
  importSessionId: id,
  importType: z.enum(PortfolioImportSessionType),
  limits: z.object({ rowsPerBucket: z.number().int().openapi({ description: 'The most rows listed in each part of `rows`, from `limit`.' }) }),
  portfolioId: id,
  rows: z.object({
    duplicate: z.array(importPreviewRowSchema),
    existingTrades: z.array(importPreviewRowSchema).openapi({ description: 'In a positions file, rows whose asset already has trades in the portfolio.' }),
    failed: z.array(importPreviewRowSchema),
    invalid: z.array(importPreviewRowSchema),
    needsAssetReview: z.array(importPreviewRowSchema),
    ready: z.array(importPreviewRowSchema),
  }),
  status: z.enum(PortfolioImportSessionStatus),
  summary: open('ImportPreviewSummary', {
    assetGroups: z.object({
      ambiguousGroups: z.number().int(),
      matchedGroups: z.number().int(),
      providerErrorGroups: z.number().int(),
      totalGroups: z.number().int(),
      unmatchedGroups: z.number().int(),
    }).optional(),
    blockingRows: z.number().int(),
    canConfirm: z.boolean(),
    duplicateRows: z.number().int(),
    existingTradeRows: z.number().int(),
    existingTradeSkippedRows: z.number().int().openapi({ description: 'Of `existingTradeRows`, those still skipped.' }),
    failedRows: z.number().int(),
    failureClass: z.enum(ANALYTICS_IMPORT_FAILURE_REASONS).optional().openapi({ description: 'For a failed import: why the file could not be read or the import stopped.' }),
    failureReason: z.string().optional(),
    importableRows: z.number().int(),
    importedRows: z.number().int(),
    invalidRows: z.number().int(),
    needsAssetReviewRows: z.number().int(),
    readyRows: z.number().int(),
    readyTrades: z.object({ buys: z.number().int(), dividends: z.number().int(), sales: z.number().int() }).optional().openapi({ description: 'For a trades file: what `readyRows` holds, by kind.' }),
    skippedRowReasons: z.array(z.object({ reason: z.enum(NON_TRADE_ROW_KINDS), rows: z.number().int() })).optional().openapi({ description: 'The kinds of row left out as not trades, most first.' }),
    skippedRows: z.number().int(),
    terminalKind: z.enum(['cancelled', 'duplicate_only', 'expired', 'failed', 'partial_success', 'success']).optional().openapi({ description: 'How the import ended.' }),
    totalRows: z.number().int(),
    unsupportedAssets: z.array(z.object({ skippedRows: z.number().int(), symbol: z.string() })).optional(),
  }),
});

export const uploadUrlSchema = open('UploadUrl', {
  expiresAt: dateTime.optional(),
  key: z.string(),
  uploadUrl: z.string(),
});

export const csvFileSchema = z.string().openapi('CsvFile', { description: 'A CSV file' });

/** A card installment on the bills calendar, on its scheduled day: paid once posted, otherwise projected. */
export const recurringInstallmentSchema = open('RecurringInstallment', {
  amount: money,
  currency: z.string(),
  date,
  installmentCount: z.number().int(),
  installmentNumber: z.number().int(),
  installmentPlanKey: id,
  name: z.string(),
  status: z.enum(['paid', 'projected']),
});

const installmentShape = {
  amount: money,
  dueDate: date.nullable(),
  installmentNumber: z.number().int(),
  postedAmount: nullableNumber,
  postedDate: date.nullable(),
  scheduledDate: date,
  statementDate: date.nullable(),
  status: z.enum(['paid', 'unmatched', 'upcoming']),
  transactionKey: nullableNumber,
};

/**
 * One scheduled installment of a plan. A projection, never a transaction: `paid` once a posted
 * transaction is linked to it, `upcoming` from its scheduled day on, `unmatched` when that day passed
 * with no posted transaction linked.
 */
export const installmentSchema = open('Installment', installmentShape);

const installmentPlanShape = {
  accountKey: id,
  accountName: nullableString,
  categoryKey: nullableNumber,
  currency: z.string(),
  description: z.string(),
  installmentCount: z.number().int(),
  installmentPlanKey: id,
  nextInstallment: installmentSchema.nullable(),
  paidAmount: money,
  paidCount: z.number().int(),
  purchaseDate: date,
  remainingAmount: money,
  remainingCount: z.number().int(),
  totalAmount: money,
  unmatchedCount: z.number().int(),
};

/** A card purchase in monthly installments. Amounts are positive, in the account's currency. */
export const installmentPlanSchema = open('InstallmentPlan', installmentPlanShape);

export const installmentPlanDetailSchema = open('InstallmentPlanDetail', {
  ...installmentPlanShape,
  installments: z.array(installmentSchema),
});

/** What is still to come on a card: the sum of its plans' upcoming installments. */
export const installmentCommitmentSchema = open('InstallmentCommitment', {
  accountKey: id,
  accountName: nullableString,
  activePlanCount: z.number().int(),
  currency: z.string(),
  nextInstallment: open('InstallmentCommitmentNext', {
    amount: money,
    date,
    description: z.string(),
    installmentCount: z.number().int(),
    installmentNumber: z.number().int(),
    installmentPlanKey: id,
  }).nullable(),
  remainingAmount: money,
  remainingCount: z.number().int(),
});

/** Posted transactions that look like one purchase's installments. Only a suggestion: nothing is created until it is accepted. */
export const installmentSuggestionSchema = open('InstallmentSuggestion', {
  accountKey: id,
  accountName: nullableString,
  currency: z.string(),
  description: z.string(),
  installmentAmount: money,
  installmentCount: z.number().int(),
  key: z.string(),
  purchaseDate: date,
  totalAmount: money,
  transactions: z.array(open('InstallmentSuggestionTransaction', {
    amount: money,
    description: z.string(),
    installmentNumber: z.number().int(),
    transactionDate: date,
    transactionKey: id,
  })),
});
/** A transaction that could be a loan's repayment, scored, with how it would split. */
export const loanRepaymentCandidateSchema = open('LoanRepaymentCandidate', {
  amount: money.openapi({ description: 'The positive payment amount in the transaction’s settlement currency.' }),
  candidateScore: z.number(),
  confidence: z.enum(['HIGH', 'LOW', 'MEDIUM']),
  maximumPaymentAmount: nullableNumber.describe('The bank-confirmed cap in the loan currency, or null when only an estimate or manual allocation is available.'),
  outstandingPrincipal: money.openapi({ description: 'Outstanding loan principal on the payment date, or today if the payment has no date.' }),
  reasons: z.array(z.string()),
  suggestedAllocation: z.object({
    feeAmount: money,
    interestAmount: money,
    needsReview: z.boolean(),
    negativeAmortization: z.boolean(),
    principalAmount: money,
    totalPaymentAmount: money,
  }).nullable().describe('A suggested split in the loan currency. Null if unavailable and includeUnpriced is enabled.'),
  transaction: z.object({
    accountName: nullableString,
    currencyCode: nullableString,
    description: nullableString,
    merchantName: z.string().optional().openapi({ description: 'Absent without a merchant.' }),
    settlementAmount: nullableNumber,
    transactionDate: dateTime.nullable(),
    transactionKey: id,
  }),
});

export const imageFileSchema = z.string().openapi('ImageFile', { description: 'An image file', format: 'binary' });

/** Response for a list endpoint: `{ [key]: Item[] }` plus any other fields. */
export function listResponse<T extends z.ZodType>(refId: string, key: string, item: T) {
  return z.object({ [key]: z.array(item) }).passthrough().openapi(refId);
}

/** Response for a single-resource endpoint: `{ [key]: Item }`. */
export function itemResponse<T extends z.ZodType>(refId: string, key: string, item: T) {
  return z.object({ [key]: item }).passthrough().openapi(refId);
}

export const marketSchemas = {
  companyInformation: z.object({
    companyInformation: companyInformationResponseSchema.openapi('CompanyInformation').nullable().openapi({ description: 'Null when no listing matches the ticker. `beta`, `ceo`, `description`, `employees`, `image`, `industry`, `sector` and `website` are null for now: no provider sends them.' }),
  }).openapi('CompanyInformationResponse'),
  earnings: earningsResponseSchema.openapi('Earnings'),
  financials: financialsResponseSchema.openapi('Financials'),
  fundamentals: fundamentalsResponseSchema.openapi('Fundamentals'),
  historicalDividend: historicalDividendResponseSchema.openapi('HistoricalDividend'),
  historicalPrice: historicalPriceResponseSchema.openapi('HistoricalPrice'),
  news: newsResponseSchema.openapi('News'),
  quote: quoteResponseSchema.openapi('Quote'),
  knownTicker: knownTickerResponseSchema.openapi('KnownTicker'),
  searchTicker: searchTickerResponseSchema.openapi('TickerSearch'),
} as const;
