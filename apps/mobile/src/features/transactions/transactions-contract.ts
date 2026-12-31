import { UNCATEGORIZED } from '@wondermoney/shared/first-spending'
import { z } from 'zod'

import { parseRuleSuggestion } from '@/features/rules/rules-contract'
import { transactionRowMerchantSchema } from '@/features/merchants/merchant-contract'
import { SHARED_MEMBER, transactionAttributionSchema, type SpentByValue } from '@/features/household/member-attribution'
import { tagSchema } from '@/features/tags/tags-contract'
import { amountsCompletenessSchema } from '@/lib/api/completeness'
import { fxRateDateSchema, fxStatusSchema } from '@/lib/api/fx-status'
import { readEndpoint, tolerantEnum, writeEndpoint } from '@/lib/api/runtime-schema'
import { deviceTimeZone } from '@/lib/dates/transaction-date'

import { reimbursementLinkSchema } from './reimbursements-contract'
import { matchTransactionSchema } from './transaction-match-contract'

const money = z.number().finite()
const currency = z.object({ code: z.string().regex(/^[A-Z]{3}$/) })
const positiveId = z.number().int().positive()
const transactionId = z.number().int().safe().refine((value) => value !== 0)

const category = z.object({
  categoryKey: positiveId,
  name: z.string().min(1).max(255),
  icon: z.string().nullable().optional(),
  bgColor: z.string().optional(),
  textColor: z.string().optional(),
  isSystemCategory: z.boolean(),
  countsAsSpending: z.boolean().optional(),
}).passthrough()

export const TRANSFER_DESTINATION_TYPES = ['account', 'portfolio', 'goal'] as const
export type TransferDestinationType = (typeof TRANSFER_DESTINATION_TYPES)[number]

/**
 * How an entry typed on a bank-connected account stands with the bank's balance: `waiting` for the
 * bank to send it and counted in the account's expected balance, `upcoming` when it counts from its
 * date on, `not_sent` in time and counted no more, or `in_balance`, as a person said.
 */
const BANK_WAITS = ['in_balance', 'not_sent', 'upcoming', 'waiting'] as const
export type BankWait = (typeof BANK_WAITS)[number]

/** Where an outgoing transfer went: another household account, a portfolio or a goal. */
const transferDestination = z.object({
  type: z.enum(TRANSFER_DESTINATION_TYPES),
  key: positiveId,
  name: z.string().max(1000).nullish(),
})

/**
 * One line of a split transaction, as the list and the split endpoints return it. A split shares
 * one transaction's amount over several categories; the lines always add up to that amount, each
 * with its sign. A row that is not split has no lines.
 */
const transactionSplitLine = z.object({
  transactionSplitKey: positiveId,
  /** In the transaction's settlement (account) currency, signed. */
  amount: money,
  /** The line's share in the owner's currency; null when the transaction has no converted amount. */
  appuserAmount: money.nullable().optional(),
  /** Null for an uncategorized line. */
  category: category.nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  position: z.number().int().nonnegative(),
  /**
   * The person whose share this line is, when the transaction is shared in an expense group
   * (#98); such a split is the group's, and the split endpoints refuse it. Optional: an older
   * server omits it. A malformed value reads as none rather than failing the ledger.
   */
  expenseGroupMember: z.object({
    expenseGroupKey: positiveId,
    expenseGroupMemberKey: positiveId,
    isHouseholdMember: z.boolean(),
    name: z.string().max(255),
  }).nullable().optional().catch(null),
})

const recurringSeries = z.object({
  recurringSeriesKey: positiveId,
  displayName: z.string().min(1).max(255),
  // Values this build doesn't know read as 'unknown', so one new recurring type or status can't
  // fail the whole transaction list.
  type: tolerantEnum(['subscription', 'bill'], 'unknown'),
  amountType: tolerantEnum(['fixed', 'variable'], 'unknown'),
  status: tolerantEnum(['candidate', 'confirmed', 'dismissed', 'ended', 'paused'], 'unknown'),
})

/**
 * The installment a posted row was linked to ("3/12"). Optional: a server from before installment
 * plans omits it, and the row reads as an ordinary one. A malformed value reads as none.
 */
const transactionInstallment = z.object({
  installmentPlanKey: positiveId,
  installmentNumber: positiveId,
  installmentCount: positiveId,
})
export type TransactionInstallmentDto = z.infer<typeof transactionInstallment>

const transactionBaseShape = {
  transactionKey: transactionId,
  transactionDate: z.iso.datetime(),
  transactionTypeKey: z.object({ name: z.string().min(1).max(100) }).optional(),
  accountKey: z.object({
    accountKey: positiveId,
    accountName: z.string().max(255).nullish(),
    accountFinancialInstitutionKey: z.object({ logoUrl: z.string().nullable().optional() }).nullable().optional(),
    currencyKey: currency,
  }),
  description: z.string().max(500).nullable().optional(),
  descriptionDirty: z.string().max(1000).nullable().optional(),
  settlementAmount: money.nullish(),
  editedSettlementAmount: money.nullable().optional(),
  uneditedSettlementAmount: money.nullish(),
  settlementCurrencyKey: currency.nullish(),
  appuserSettlementAmount: money.nullish(),
  appuserCurrencyKey: currency.nullish(),
  balance: money.nullish(),
  appuserCurrencyBalance: money.nullish(),
  // How `appuserSettlementAmount` was converted; optional, an older API doesn't send them.
  fxStatus: fxStatusSchema,
  fxRateDate: fxRateDateSchema,
  // The merchant with its logo fields (MerchantDto); a server from before logos sends only `{ name }`.
  transactionMerchantKey: transactionRowMerchantSchema.nullable().optional(),
  reviewed: z.boolean(),
  hidden: z.boolean().optional(),
  // The bank sent the row, so it can be hidden but not deleted. Optional: an older API omits it.
  bankSynced: z.boolean().optional(),
  // Entered by hand: its date may be any day.
  dateEditable: z.boolean().optional(),
  // The bank sent it, and a person may give it a date of their own near the bank's (`own-date.ts`).
  // Optional: an older API omits both.
  ownDateEditable: z.boolean().optional(),
  // The bank's date, while `transactionDate` is one the person chose; it may be the same day.
  bankTransactionDate: z.iso.datetime().nullable().optional(),
  appuserTransactionCategories: z.array(category),
  // Optional: a server from before tags omits the field, and the row reads as untagged.
  tags: z.array(tagSchema).optional(),
  // Optional: a server from before splits omits the field, and the row reads as unsplit.
  splits: z.array(transactionSplitLine).optional(),
  recurringSeries: recurringSeries.nullable(),
  // Optional: a server from before transfer destinations omits it. A destination of a type this
  // build does not know reads as none rather than failing the list.
  transferDestination: transferDestination.nullable().optional().catch(null),
  installment: transactionInstallment.nullable().optional().catch(null),
  // Reimbursement links (refund to expense), only those whose other side the reader can see.
  // Optional: a server from before them omits the field, and the row reads as unlinked. A
  // malformed list reads as none rather than failing the whole ledger.
  reimbursements: z.array(reimbursementLinkSchema).optional().catch([]),
  // Entered or imported on an account a bank feeds, so it may be matched with the bank's transaction,
  // and the one the API suggests. Optional: an older API omits both; a malformed value reads as none.
  bankMatchable: z.boolean().optional().catch(false),
  matchSuggestion: matchTransactionSchema.nullable().optional().catch(null),
  // Null for a row that waits for no bank. Optional: an older API omits both, and a state this build
  // does not know, or a malformed value, reads as none.
  bankWait: tolerantEnum(BANK_WAITS, null).nullable().optional().catch(null),
  // The reader may say whether the bank's balance has the entry, or take that back.
  bankWaitAnswerable: z.boolean().optional().catch(false),
  // Who the money is attributed to ("Spent by"). Optional: an older API omits it, and a malformed
  // value reads as none rather than failing the ledger.
  attribution: transactionAttributionSchema.nullable().optional().catch(null),
} as const

const accountTransactionSchema = z.object(transactionBaseShape)
export const aggregateTransactionSchema = z.object({
  ...transactionBaseShape,
  loanRepayment: z.object({
    loanKey: positiveId,
    loanKeys: z.array(positiveId).min(1),
    loanName: z.string().min(1).max(1000),
    // The loan is another member's, so `loanName` is a neutral label. Optional: an older API omits it.
    loanNameHidden: z.boolean().optional(),
    // Every repayment needs review, so the whole payment counts as spending. Optional: an older API omits it.
    paused: z.boolean().optional(),
    principalAmount: money,
    interestAmount: money,
    feeAmount: money,
    spendingAmount: money,
  }).optional(),
})

/**
 * Paging facts the list endpoints return beside the rows. `total` counts every
 * matching row (synthetic opening-balance rows included, like the page itself),
 * so "Showing 101 of 342" compares like with like; it is `null` on later pages.
 * `nextCursor` is passed back for the next page, and is null on the last one.
 * All are optional so an older server that omits them still parses.
 */
const pageFacts = {
  total: z.number().int().nonnegative().nullable().optional(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().max(64).nullable().optional(),
  /** The matching rows' sums in the reader's currency, on the first page only; an older server sends none. */
  moneyIn: z.number().finite().nullable().optional(),
  moneyOut: z.number().finite().nullable().optional(),
  /** What the matching rows add up to in the reader's currency, summed as a report sums them; the first page only. */
  totalAmount: z.number().finite().nullable().optional(),
  completeness: amountsCompletenessSchema.nullable().optional().catch(undefined),
}
export const aggregateTransactionsResponseSchema = z.object({
  transactions: z.array(aggregateTransactionSchema),
  ...pageFacts,
})
export const accountTransactionsResponseSchema = z.object({
  transactions: z.array(accountTransactionSchema),
  ...pageFacts,
})

/**
 * The home's review status: how many transactions await review and what their
 * absolute amounts add up to in the reader's base currency. `count` is the
 * list's `total` for `unreviewedOnly=true`; the API computes both from one query.
 */
export const transactionReviewSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  totalAbs: money,
  currency: z.string().regex(/^[A-Z]{3}$/),
})
export type TransactionReviewSummaryDto = z.infer<typeof transactionReviewSummarySchema>

export type TransactionFilters = Readonly<{
  fromDate?: string
  toDate?: string
  /** The calendar the range was counted in, when a link names one; absent, the device's. */
  timeZone?: string
  needsReview?: boolean
  includeHidden?: boolean
  /** Tag keys; the server returns rows carrying any of them. */
  tagIds?: readonly number[]
  /** Category keys; the server returns rows assigned to any of them. */
  categoryIds?: readonly number[]
  uncategorized?: boolean
  /** Account keys; the server returns rows on any of them (the all-accounts ledger only). */
  accountIds?: readonly number[]
  /** `TransactionType.name` values; the server returns rows of any of them. */
  transactionTypes?: readonly string[]
  /** Merchant keys; the server returns rows of any of them. */
  merchantIds?: readonly number[]
  /** Rows stored in this member currency (a report's currency filter). */
  memberCurrency?: string
  /** Part of a merchant's name, matched by the server over every row (no case, no accents). */
  merchantSearch?: string
  /** Money in or money out only. */
  direction?: 'in' | 'out'
  /** Leave out transfers between the household's own accounts. */
  excludeTransfers?: boolean
  /** Leave out rows wholly in categories that are not spending. */
  excludeNonSpending?: boolean
  /** The statuses that count; omitted leaves the API's default. */
  statuses?: readonly ('BOOKED' | 'PENDING')[]
  /** Members' appuser keys or `shared`: only the rows attributed to them (the member filter). */
  memberKeys?: readonly (number | typeof SHARED_MEMBER)[]
  /** Rows per page; 1 only asks whether there is any row at all. */
  limit?: 1 | 25 | 100 | 500
}>
export type TransactionDto = z.infer<typeof aggregateTransactionSchema>

/**
 * The query for `filters`. A date range goes with the device's time zone (`timeZone`), so the API
 * counts a bank booking (a date with no time) on the calendar day the range was picked in.
 */
/**
 * The list's server filters as the API names them, without paging: the query of the list, and the
 * `filter` a bulk change or delete takes for "every matching row". Unset filters are left out
 * (the API refuses a key it does not know, so nothing extra is sent).
 */
export const transactionFilterParams = (filters: TransactionFilters, timeZone: string | undefined = filters.timeZone ?? deviceTimeZone()): Record<string, string> => {
  const values: Record<string, string> = {}
  if (filters.fromDate) values.fromDate = String(Date.parse(filters.fromDate))
  if (filters.toDate) values.toDate = String(Date.parse(filters.toDate))
  if ((filters.fromDate || filters.toDate) && timeZone) values.timezone = timeZone
  if (filters.needsReview) values.unreviewedOnly = 'true'
  if (filters.includeHidden) values.includeHidden = 'true'
  if (filters.tagIds && filters.tagIds.length > 0) values.tagKeys = filters.tagIds.join(',')
  if (filters.uncategorized) values.categoryKeys = UNCATEGORIZED
  else if (filters.categoryIds && filters.categoryIds.length > 0) values.categoryKeys = filters.categoryIds.join(',')
  if (filters.accountIds && filters.accountIds.length > 0) values.accountKeys = filters.accountIds.join(',')
  if (filters.transactionTypes && filters.transactionTypes.length > 0) values.transactionTypes = filters.transactionTypes.join(',')
  if (filters.merchantIds && filters.merchantIds.length > 0) values.merchantKeys = filters.merchantIds.join(',')
  if (filters.memberCurrency) values.memberCurrency = filters.memberCurrency
  if (filters.merchantSearch?.trim()) values.merchantSearch = filters.merchantSearch.trim()
  if (filters.direction) values.direction = filters.direction
  if (filters.excludeTransfers) values.excludeTransfers = 'true'
  if (filters.excludeNonSpending) values.excludeNonSpending = 'true'
  if (filters.statuses && filters.statuses.length > 0) values.statuses = filters.statuses.join(',')
  if (filters.memberKeys && filters.memberKeys.length > 0) values.memberKeys = filters.memberKeys.join(',')
  return values
}

const encodeFilters = (filters: TransactionFilters, timeZone: string | undefined, cursor?: string): string => {
  // A list names the time zone with no dates too: it also decides the days an entry waits for the bank.
  const params = { ...transactionFilterParams(filters, timeZone), ...(timeZone ? { timezone: timeZone } : {}) }
  const values = Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
  if (filters.limit) values.push(`limit=${filters.limit}`)
  if (cursor) values.push(`cursor=${encodeURIComponent(cursor)}`)
  return values.length ? `?${values.join('&')}` : ''
}

/** `cursor`: the `nextCursor` of the page before; absent for the first page. */
export function createAggregateTransactionsEndpoint(filters: TransactionFilters, timeZone: string | undefined = filters.timeZone ?? deviceTimeZone(), cursor?: string) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/transaction${encodeFilters(filters, timeZone, cursor)}`,
    schema: aggregateTransactionsResponseSchema,
  })
}

export function createAccountTransactionsEndpoint(accountId: number, filters: TransactionFilters, timeZone: string | undefined = filters.timeZone ?? deviceTimeZone(), cursor?: string) {
  if (!Number.isSafeInteger(accountId) || accountId <= 0) throw new Error('A positive safe account id is required.')
  const query = encodeFilters(filters, timeZone, cursor)
  const joiner = query ? '&' : '?'
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/${accountId}/transaction${query}${joiner}accountId=${accountId}`,
    schema: accountTransactionsResponseSchema,
  })
}

export const transactionReviewSummaryEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account/transaction/review-summary',
  schema: transactionReviewSummarySchema,
})

/**
 * The bulk update answers `{ ruleSuggestion }`: a rule to offer after a recategorization that
 * repeats a pattern, or null. Anything else (an older API's empty body) reads as no suggestion.
 */
export const updateTransactionsEndpoint = writeEndpoint({
  method: 'PATCH',
  path: '/v1/account/transaction',
  schema: z.unknown().transform((body) => ({ ruleSuggestion: parseRuleSuggestion(body) })),
})

/** The API's cap on one bulk change or delete, by ids or by filter. */
export const BULK_TRANSACTION_LIMIT = 5000

/**
 * What a bulk delete did. Rows the bank sent are never deleted (the next sync would send them
 * again); they come back as skipped, with their ids, so the app can offer to hide them.
 */
export const deleteTransactionsResponseSchema = z.object({
  deletedTransactionIds: z.array(positiveId),
  skipped: z.array(z.object({ reason: z.string(), transactionIds: z.array(positiveId) })),
})
export type DeleteTransactionsResult = z.infer<typeof deleteTransactionsResponseSchema>

export const deleteTransactionsEndpoint = writeEndpoint({
  method: 'DELETE',
  path: '/v1/account/transaction',
  schema: deleteTransactionsResponseSchema,
})

/** One row: 204, or 409 for a row the bank sent. */
export function createDeleteTransactionEndpoint(transactionId: number, pairedEntry?: 'keep' | 'delete') {
  if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new Error('A positive safe transaction id is required.')
  return writeEndpoint({ method: 'DELETE', path: `/v1/account/transaction/${transactionId}${pairedEntry ? `?pairedEntry=${pairedEntry}` : ''}`, schema: z.undefined(), successStatuses: [204] })
}

/** `PUT .../bank-balance`: whether the bank's balance already has an entry; 409 `transaction_not_waiting` when that no longer applies. */
export function createAnswerBankWaitEndpoint(transactionId: number) {
  return writeEndpoint({
    method: 'PUT',
    path: `/v1/account/transaction/${positiveId.parse(transactionId)}/bank-balance`,
    schema: z.object({ transactionKey: positiveId }),
  })
}

export type EditTransactionAmountDraft = Readonly<{ transactionId: number; updatedAmount?: string; settlementCurrency?: string; description?: string; transactionDate?: string | null }>
export type FrozenEditTransactionAmount = Readonly<{
  transactionId: number
  payload: Readonly<{ updatedAmount?: string; settlementCurrency?: string; description?: string; transactionDate?: string | null }>
}>

const signedNumericString = z.string().trim().regex(/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/)
const editableDescription = z.string().trim().max(255)

/** The amount typed over a row's size, with the direction the row had before any edit; as typed when it had no amount. */
export function signedAmountEdit(typed: string, uneditedAmount: number | null): string {
  if (!uneditedAmount) return typed
  const size = typed.replace(/^[-+]/, '')
  return uneditedAmount < 0 && Number(size) !== 0 ? `-${size}` : size
}

/** Resolves an edit-amount draft into the exact API body. The server, not this client, enforces
 * the magnitude-can-only-shrink-toward-zero rule, since it depends on the transaction's original
 * signed amount, which this draft does not carry. The caller signs the amount
 * (`signedAmountEdit`). `description` is only included in the payload
 * when the caller supplied one, so amount-only callers keep sending the original minimal body.
 * `settlementCurrency` says which currency the amount is in, for a row in another currency than its
 * account's: the row's, or the account's, to say what the account was charged. `transactionDate`
 * is a `YYYY-MM-DD` day; null goes back to the bank's own date. */
export function freezeEditTransactionAmount(draft: EditTransactionAmountDraft): FrozenEditTransactionAmount {
  const transactionId = positiveId.parse(draft.transactionId)
  const updatedAmount = draft.updatedAmount === undefined ? undefined : signedNumericString.parse(draft.updatedAmount)
  if (updatedAmount !== undefined && !Number.isFinite(Number(updatedAmount))) throw new Error('Amount must be a real number.')
  const transactionDate = draft.transactionDate == null ? draft.transactionDate : z.iso.date().parse(draft.transactionDate)
  const description = draft.description === undefined ? undefined : editableDescription.parse(draft.description)
  if (transactionDate === undefined && updatedAmount === undefined && description === undefined) throw new Error('A date, amount or description is required.')
  return Object.freeze({
    transactionId,
    payload: Object.freeze({
      ...(updatedAmount === undefined ? {} : { updatedAmount }),
      ...(updatedAmount === undefined || draft.settlementCurrency === undefined ? {} : { settlementCurrency: currency.shape.code.parse(draft.settlementCurrency) }),
      ...(description === undefined ? {} : { description }),
      ...(transactionDate === undefined ? {} : { transactionDate }),
    }),
  })
}

export function createEditTransactionAmountEndpoint(transactionId: number) {
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/account/transaction/${positiveId.parse(transactionId)}`,
    schema: z.unknown(),
  })
}

/** "Spent by": a member, Shared, or `null` to follow the account again. */
export type SpentByDraft = Readonly<{ transactionId: number; attributedAppuserKey: SpentByValue }>
export type FrozenSpentBy = Readonly<{ transactionId: number; payload: Readonly<{ attributedAppuserKey: SpentByValue }> }>

const spentByValue = z.union([z.literal(SHARED_MEMBER), positiveId]).nullable()

/** The exact `PATCH /v1/account/transaction/:id` body that sets (or clears) "Spent by". */
export function freezeSpentBy(draft: SpentByDraft): FrozenSpentBy {
  return Object.freeze({
    transactionId: positiveId.parse(draft.transactionId),
    payload: Object.freeze({ attributedAppuserKey: spentByValue.parse(draft.attributedAppuserKey) }),
  })
}

export const TRANSFER_TYPES = ['TRANSFER_OUT', 'TRANSFER_IN'] as const
export type TransactionTypeChoice = 'TRANSFER_OUT' | 'TRANSFER_IN' | 'PAYMENT' | 'DEPOSIT'

export const isTransferType = (type: string | null | undefined): boolean => type === 'TRANSFER_OUT' || type === 'TRANSFER_IN'

/**
 * A change to how a transaction is typed: marked as a transfer between the household's own money
 * (left out of spending and income), or back to an ordinary payment or deposit. The type follows
 * the amount's sign; the destination only applies to money going out.
 */
const transferPreviewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual'), currency: currency.shape.code, amount: money.nullable(), differentCurrency: z.boolean() }),
  z.object({ kind: z.literal('bank') }),
  // A deposit there may be the other side, and is for the person to look at.
  z.object({ kind: z.literal('review') }),
  z.object({ kind: z.literal('unavailable') }),
])
export type TransferPreview = z.infer<typeof transferPreviewSchema>

export function transferPreviewEndpoint(transactionKey: number, accountKey: number) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/transaction/${positiveId.parse(transactionKey)}/transfer-preview?accountKey=${positiveId.parse(accountKey)}`,
    schema: transferPreviewSchema,
  })
}

export type TransferEditDraft = Readonly<{
  incoming?: Readonly<{ amount?: number }>
  transactionId: number
  /** The row's amount sign: money out or money in. */
  direction: 'debit' | 'credit'
  transfer: boolean
  /** Outgoing transfers only. Undefined leaves it as it is; null clears it. */
  destination?: Readonly<{ type: TransferDestinationType; key: number }> | null
}>
export type FrozenTransferEdit = Readonly<{
  transactionId: number
  payload: Readonly<{ transferIncoming?: Readonly<{ amount?: number }>; transactionType: TransactionTypeChoice; transferDestination?: Readonly<{ type: TransferDestinationType; key: number }> | null }>
}>

export function freezeTransferEdit(draft: TransferEditDraft): FrozenTransferEdit {
  const transactionId = positiveId.parse(draft.transactionId)
  const outgoing = draft.direction === 'debit'
  const transactionType: TransactionTypeChoice = draft.transfer
    ? (outgoing ? 'TRANSFER_OUT' : 'TRANSFER_IN')
    : (outgoing ? 'PAYMENT' : 'DEPOSIT')
  if (draft.destination != null && !(draft.transfer && outgoing)) throw new Error('Only money going out as a transfer has a destination.')
  if (draft.incoming && draft.destination?.type !== 'account') throw new Error('Choose a manual account.')
  const incoming = draft.incoming ? Object.freeze(z.object({ amount: z.number().positive().optional() }).parse(draft.incoming)) : undefined
  const destination = draft.destination == null
    ? draft.destination
    : Object.freeze({ type: z.enum(TRANSFER_DESTINATION_TYPES).parse(draft.destination.type), key: positiveId.parse(draft.destination.key) })
  return Object.freeze({
    transactionId,
    payload: Object.freeze(destination === undefined || !draft.transfer || !outgoing ? { transactionType } : { transactionType, transferDestination: destination, ...(incoming && { transferIncoming: incoming }) }),
  })
}

/** One line of a split transaction, as the list and the split endpoints return it. */
export type TransactionSplitLineDto = z.infer<typeof transactionSplitLine>

/** One line of a `PUT .../splits` request. */
export type TransactionSplitLineRequest = Readonly<{
  /** Null for an uncategorized line. */
  categoryId: number | null
  /** A dot decimal in the settlement currency, with the transaction's sign ("-12.5"). */
  amount: string
  notes: string | null
}>

export type SetTransactionSplitsDraft = Readonly<{
  transactionId: number
  lines: readonly TransactionSplitLineRequest[]
}>
export type FrozenSetTransactionSplits = Readonly<{
  transactionId: number
  payload: readonly TransactionSplitLineRequest[]
}>

/** The API stores line amounts with four decimals and takes at most this many lines. */
const SPLIT_LINE_AMOUNT = /^-?(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/
export const MAX_SPLIT_LINES = 50

const splitLineRequest = z.object({
  categoryId: positiveId.nullable(),
  amount: z.string().trim().regex(SPLIT_LINE_AMOUNT),
  notes: z.string().trim().max(500).nullable(),
}).strict()

/**
 * Resolves the editor's lines into the exact `PUT .../splits` body. The API checks the rules that
 * need the transaction (at least two lines, the signs, the sum); this only guarantees the shape.
 */
export function freezeSetTransactionSplits(draft: SetTransactionSplitsDraft): FrozenSetTransactionSplits {
  const transactionId = positiveId.parse(draft.transactionId)
  if (draft.lines.length < 2) throw new Error('A split needs at least two lines.')
  if (draft.lines.length > MAX_SPLIT_LINES) throw new Error(`A split takes at most ${MAX_SPLIT_LINES} lines.`)
  const lines = draft.lines.map((line) => {
    const parsed = splitLineRequest.parse({
      categoryId: line.categoryId,
      amount: line.amount,
      notes: line.notes === null ? null : line.notes.trim() === '' ? null : line.notes,
    })
    return Object.freeze({
      categoryId: parsed.categoryId,
      amount: parsed.amount,
      notes: parsed.notes,
    })
  })
  return Object.freeze({ transactionId, payload: Object.freeze(lines) })
}

/** `PUT /v1/account/transaction/:id/splits`: replace every line of the transaction's split. */
export function createSetTransactionSplitsEndpoint(transactionId: number) {
  return writeEndpoint({
    method: 'PUT',
    path: `/v1/account/transaction/${positiveId.parse(transactionId)}/splits`,
    schema: z.object({
      transaction: z.object({
        transactionKey: z.number().int(),
        splits: z.array(transactionSplitLine),
      }).passthrough(),
    }),
  })
}

/** `DELETE /v1/account/transaction/:id/splits`: remove the split, keeping the largest line's category. */
export function createRemoveTransactionSplitsEndpoint(transactionId: number) {
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/account/transaction/${positiveId.parse(transactionId)}/splits`,
    schema: z.object({
      transaction: z.object({
        transactionKey: z.number().int(),
        splits: z.array(transactionSplitLine),
      }).passthrough(),
    }),
  })
}
