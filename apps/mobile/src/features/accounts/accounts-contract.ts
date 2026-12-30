import { z } from 'zod'

import { accountAttributionSchema } from '../household/member-attribution'
import { fxRateDateSchema, fxStatusSchema } from '../../lib/api/fx-status'
import { readEndpoint, tolerantEnum, writeEndpoint } from '../../lib/api/runtime-schema'
import { onDeviceCalendar } from '../../lib/dates/transaction-date'

const currencySchema = z.object({
  code: z.string().regex(/^[A-Z]{3}$/),
})

const emptyWriteResponseSchema = z.undefined()

// A source this build doesn't know reads as 'unknown' ("Other source") instead of failing the
// whole accounts list.
export const accountSourceSchema = tolerantEnum(['manual', 'open_banking'], 'unknown')

/**
 * Which file an account's CSV import reads: `bank` is the bank's own statement export,
 * `generic` the fixed-column format in transactions/generic-csv-format.ts. A value this build
 * doesn't know reads as `unknown`, which the import screen answers with a safe message instead of
 * guessing a format. It is optional because an older API doesn't send it.
 */
export const csvImportFormatSchema = tolerantEnum(['bank', 'generic'], 'unknown')
export type CsvImportFormat = z.infer<typeof csvImportFormatSchema>

export const syncStalenessSchema = tolerantEnum(['fresh', 'stale', 'very_stale', 'error'], 'unknown')

/** Sync freshness for an open-banking account (web `SyncStatus`). */
export const syncStatusSchema = z.object({
  staleness: syncStalenessSchema,
  lastSyncedAt: z.iso.datetime().nullish().catch(null),
})

/**
 * A credit card's cycle and limit. Optional and lenient on read: an older API does not send it,
 * and a malformed one must not fail the whole accounts list.
 */
export const creditCardSettingsSchema = z.object({
  statementCloseDay: z.number().int().min(1).max(31),
  paymentDueDay: z.number().int().min(1).max(31),
  creditLimit: z.number().finite().nullish().catch(null),
  minimumPaymentPercent: z.number().finite().nullish().catch(null),
})

export type CreditCardSettingsDto = z.infer<typeof creditCardSettingsSchema>

/**
 * A bank account's balance with the entries typed on it that the bank has not sent yet. `balance` and
 * each `amount` are signed, in the account's currency, and the bank's `balance` plus the amounts is
 * `balance`; `appuserCurrencyBalance` is in the owner's currency, null without a rate.
 */
export const expectedBalanceSchema = z.object({
  appuserCurrencyBalance: z.number().finite().nullable(),
  balance: z.number().finite(),
  entries: z.array(z.object({
    amount: z.number().finite(),
    description: z.string().nullish(),
    merchantName: z.string().nullish(),
    transactionDate: z.string(),
    transactionKey: z.number().int().positive(),
  })),
})
export type ExpectedBalanceDto = z.infer<typeof expectedBalanceSchema>

/**
 * The caller's access to an account (#95): `owner` owns it, `write` may change it and its
 * transactions, `read` only sees them. A value this build doesn't know reads as `null` and then
 * falls back as a missing one does (the server enforces writes either way).
 */
export const accountAccessSchema = tolerantEnum(['owner', 'write', 'read'], null)
export type AccountAccess = 'owner' | 'write' | 'read'

/**
 * An older API sends no `myAccess`: before per-member sharing every account a member could see,
 * they could edit, so it reads as `owner` for their own and `write` for anyone else's.
 */
export const resolveAccountAccess = (account: { isOwnedByViewer: boolean; myAccess?: AccountAccess | null }): AccountAccess => (
  account.myAccess ?? (account.isOwnedByViewer ? 'owner' : 'write')
)

const accountSummaryObjectSchema = z.object({
  accountFinancialInstitutionKey: z.object({
    displayName: z.string().max(255).nullable(),
    logoUrl: z.string().nullable(),
  }).nullable(),
  accountKey: z.number().int().positive(),
  accountName: z.string().max(255).nullable(),
  accountOwnerAppuserKey: z.object({
    currencyKey: currencySchema,
  }),
  appuserCurrencyBalance: z.number().finite().nullable(),
  balance: z.number().finite().nullable(),
  currencyKey: currencySchema,
  // Household privacy state + whether the viewer owns the account. Who else sees it, and how,
  // is the account's sharing (`GET /v1/account/:id/shares`); `myAccess` is the caller's part.
  isOwnedByViewer: z.boolean(),
  isPrivate: z.boolean(),
  refreshedAt: z.iso.datetime().nullable(),
  // Set while the balance is derived from the transactions because the bank sent none; the
  // balance then reads as of `refreshedAt`. Lenient: an older API omits it.
  balanceDerivedAt: z.iso.datetime().nullish().catch(null),
  // Since when the bank no longer gives access to this account (closed there, or left out of the
  // consent). Lenient: an older API omits it, and an unreadable date says nothing.
  bankUnavailableSince: z.iso.datetime().nullish().catch(null),
  source: accountSourceSchema,
  csvImportFormat: csvImportFormatSchema.optional(),
  // Web reads these too (lib/api/account/useAccounts.ts). Each is optional and falls back to
  // null when malformed, so an older API or a new shape never fails the whole accounts list.
  ownerFirstName: z.string().max(255).nullish().catch(null),
  appuserCurrencyAvailableBalance: z.number().finite().nullish().catch(null),
  syncStatus: syncStatusSchema.nullish().catch(null),
  // The account type's key ('CHECKING', 'CREDIT_CARD', 'MORTGAGE', …) for the row's glyph when there
  // is no institution logo. Optional: older APIs don't send it.
  accountType: z.string().max(255).nullish().catch(null),
  // Null when it is no different from `balance`, or on an older API. A malformed one shows nothing.
  expectedBalance: expectedBalanceSchema.nullish().catch(null),
  // How `appuserCurrencyBalance` was converted; optional, an older API doesn't send them.
  fxStatus: fxStatusSchema,
  fxRateDate: fxRateDateSchema,
  // The card's cycle and limit, or null when the account is not a credit card. Optional: an
  // older API does not send it.
  creditCard: creditCardSettingsSchema.nullish().catch(null),
  myAccess: accountAccessSchema.optional(),
  // A closed account takes no statement import. Optional: an older API does not send it, and the
  // account then reads as open.
  closed: z.boolean().optional().catch(undefined),
  // Who the account's money is attributed to (issue #96): a joint account's is Shared. Each is
  // optional and lenient: an older API omits them and the app shows no member UI for the account.
  isJoint: z.boolean().optional().catch(undefined),
  ownerAppuserKey: z.number().int().positive().nullish().catch(null),
  attribution: accountAttributionSchema.nullish().catch(null),
})

export const accountSummarySchema = accountSummaryObjectSchema.transform((account) => ({
  ...account,
  myAccess: resolveAccountAccess(account),
}))

export const accountUpdateWriteSchema = z.object({
  /** Trimmed, as the API saves it; a name of only spaces is refused like an empty one. */
  accountName: z.string().trim().min(1).max(100).optional(),
  isPrivate: z.boolean().optional(),
  /** Owner only: a joint account's spending counts as Shared. */
  isJoint: z.boolean().optional(),
}).strict()

/** The member's accounts in their new display order, each once. */
export const reorderAccountsWriteSchema = z.object({
  accountIds: z.array(z.number().int().positive()).min(1).max(1000),
}).strict()

export type AccountUpdateWrite = z.input<typeof accountUpdateWriteSchema>
export type ReorderAccountsWrite = z.input<typeof reorderAccountsWriteSchema>

/** The card settings the edit screen sends. Strict, because this builds a request body. */
export const creditCardWriteSchema = z.object({
  statementCloseDay: z.number().int().min(1).max(31),
  paymentDueDay: z.number().int().min(1).max(31),
  creditLimit: z.number().finite().min(0).nullable().optional(),
  minimumPaymentPercent: z.number().finite().min(0).max(100).nullable().optional(),
}).strict()

export type CreditCardWrite = z.input<typeof creditCardWriteSchema>

export const creditCardSettingsResponseSchema = z.object({
  creditCard: creditCardSettingsSchema,
})

export const statementDateSchema = z.iso.date()

/** One statement's totals, as `GET /v1/account/:id/statements` reports them. */
export const creditCardStatementSchema = z.object({
  periodStart: statementDateSchema,
  periodEnd: statementDateSchema,
  dueDate: statementDateSchema,
  charges: z.number().finite(),
  payments: z.number().finite(),
  balance: z.number().finite(),
  availableCredit: z.number().finite().nullable(),
  isCurrent: z.boolean(),
  status: z.enum(['open', 'closed', 'paid', 'overdue']),
})

export const creditCardStatementDetailSchema = creditCardStatementSchema.extend({
  transactions: z.array(z.object({
    amount: z.number().finite().nullable(), description: z.string().nullable(),
    merchantName: z.string().nullable(), transactionDate: statementDateSchema.nullable(), transactionKey: z.number().int(),
  })),
})

export type CreditCardStatementDto = z.infer<typeof creditCardStatementSchema>

export const creditCardStatementsResponseSchema = z.object({
  statements: z.array(creditCardStatementSchema),
})

/**
 * One card on Home (`GET /v1/account/credit-cards`): its open statement, the installments
 * scheduled in it and what its closed statements still owe.
 */
export const creditCardSummarySchema = z.object({
  accountKey: z.number().int().positive(),
  accountName: z.string().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  installments: z.object({ amount: z.number().finite(), count: z.number().int().nonnegative() }),
  openStatement: z.object({
    periodStart: statementDateSchema,
    periodEnd: statementDateSchema,
    dueDate: statementDateSchema,
    charges: z.number().finite(),
    payments: z.number().finite(),
    balance: z.number().finite(),
  }),
  // What the closed statements still owe, summed, due from the oldest; null when all are paid.
  unpaid: z.object({
    balance: z.number().finite(),
    dueDate: statementDateSchema,
    statementCount: z.number().int().positive(),
    status: z.enum(['closed', 'overdue']),
  }).nullable(),
})

export type CreditCardSummaryDto = z.infer<typeof creditCardSummarySchema>

export const creditCardSummariesResponseSchema = z.object({
  creditCards: z.array(creditCardSummarySchema),
})

const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/)

export const accountsCompletenessSchema = z.object({
  currencyCode: currencyCodeSchema,
  isComplete: z.boolean(),
  unconvertedAccounts: z.number().int().nonnegative(),
  unconvertedCurrencies: z.array(z.string()),
})

export const accountsResponseSchema = z.object({
  accounts: z.array(accountSummarySchema),
  // Viewer-currency total and completeness matching the balance series' point for today.
  // Optional and lenient so older servers that omit them still parse.
  currencyCode: currencyCodeSchema.optional().catch(undefined),
  totalBalance: z.number().finite().nullable().optional().catch(undefined),
  completeness: accountsCompletenessSchema.optional().catch(undefined),
})

export const accountDetailResponseSchema = z.object({
  account: accountSummarySchema,
  canReviewBankConnection: z.boolean().optional().catch(false),
})

export type AccountSource = z.infer<typeof accountSourceSchema>
export type AccountSummaryDto = z.infer<typeof accountSummarySchema>
export type AccountsResponseDto = z.infer<typeof accountsResponseSchema>

export const accountsEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account',
  schema: accountsResponseSchema,
})

export const isValidAccountId = (accountId: number): boolean => (
  Number.isSafeInteger(accountId) && accountId > 0
)

export function parseAccountId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const parsed = Number(value)
  return isValidAccountId(parsed) ? parsed : null
}

/** With the device's time zone: an entry counts in `expectedBalance` for a number of its calendar days. */
export function createAccountDetailEndpoint(accountId: number) {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  return onDeviceCalendar(readEndpoint({
    method: 'GET',
    path: `/v1/account/${accountId}`,
    schema: accountDetailResponseSchema,
  }))
}

export function createUpdateAccountEndpoint(accountId: number) {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/account/${accountId}`,
    schema: emptyWriteResponseSchema,
  })
}

/** The account order is per member; the API answers 400 when an id is not one the caller can see. */
export function createReorderAccountsEndpoint() {
  return writeEndpoint({
    method: 'PUT',
    path: '/v1/account/order',
    schema: emptyWriteResponseSchema,
  })
}

export function createUpdateCreditCardEndpoint(accountId: number) {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  return writeEndpoint({
    method: 'PUT',
    path: `/v1/account/${accountId}/credit-card`,
    schema: creditCardSettingsResponseSchema,
  })
}

/**
 * The card's statements. `from`/`to` are optional calendar days (`YYYY-MM-DD`); without them the
 * API answers with its default window (the last three months).
 */
export function createCreditCardStatementsEndpoint(accountId: number, range: { from?: string; to?: string } = {}) {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  const params = new URLSearchParams()
  if (range.from) params.set('from', range.from)
  if (range.to) params.set('to', range.to)
  const query = params.toString()
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/${accountId}/statements${query ? `?${query}` : ''}`,
    schema: creditCardStatementsResponseSchema,
  })
}

/** Every card the viewer sees, for Home; `member` (a key or `shared`) narrows it as net worth does. */
export function createCreditCardSummariesEndpoint(member?: string) {
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/credit-cards${member ? `?member=${encodeURIComponent(member)}` : ''}`,
    schema: creditCardSummariesResponseSchema,
  })
}

export function createCreditCardStatementDetailEndpoint(accountId: number, date: string) {
  if (!isValidAccountId(accountId) || !statementDateSchema.safeParse(date).success) throw new Error('A valid account and statement date are required.')
  return readEndpoint({ method: 'GET', path: `/v1/account/${accountId}/statements/${date}`, schema: z.object({ statement: creditCardStatementDetailSchema }) })
}

export function createDeleteAccountEndpoint(accountId: number) {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  return writeEndpoint({
    method: 'DELETE',
    path: `/v1/account/${accountId}`,
    schema: emptyWriteResponseSchema,
  })
}
