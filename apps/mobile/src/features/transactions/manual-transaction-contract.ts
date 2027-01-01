import { z } from 'zod'

import { MERCHANT_NAME_READ_MAX_LENGTH } from '@/features/merchants/merchant-contract'
import { freezeTagIds } from '@/features/tags/tags-contract'
import { keyedWriteEndpoint, readEndpoint } from '@/lib/api/runtime-schema'
import { dateOnlyTransactionDate } from '@/lib/dates/transaction-date'

const positiveId = z.number().int().positive().safe()
const boundedName = z.string().trim().min(1).max(200)
const currencyCode = z.string().regex(/^[A-Z]{3}$/)

export const transactionTypeSchema = z.object({
  transactionTypeKey: positiveId,
  name: z.string().trim().min(1).max(100),
})

export const transactionTypesResponseSchema = z.object({
  transactionTypes: z.array(transactionTypeSchema),
})

export const settlementCurrencySchema = z.object({
  currencyKey: positiveId,
  code: currencyCode,
  description: z.string().max(255).nullish(),
})

export const settlementCurrenciesResponseSchema = z.object({
  currencies: z.array(settlementCurrencySchema),
})

export const transactionMerchantSchema = z.object({
  transactionMerchantKey: positiveId,
  name: z.string().trim().min(1).max(MERCHANT_NAME_READ_MAX_LENGTH),
})

export const transactionMerchantsResponseSchema = z.object({
  transactionMerchants: z.array(transactionMerchantSchema),
})

export type TransactionTypeDto = z.infer<typeof transactionTypeSchema>
export type SettlementCurrencyDto = z.infer<typeof settlementCurrencySchema>
export type TransactionMerchantDto = z.infer<typeof transactionMerchantSchema>

export const transactionTypesEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account/transaction-types',
  schema: transactionTypesResponseSchema,
})

export const settlementCurrenciesEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account/currencies',
  schema: settlementCurrenciesResponseSchema,
})

export function createTransactionMerchantsEndpoint(search: string, limit = 20) {
  const normalized = search.trim()
  if (normalized.length > 200) throw new Error('Merchant search is too long.')
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('Merchant search limit is invalid.')
  return readEndpoint({
    method: 'GET',
    path: `/v1/account/transaction-merchants?search=${encodeURIComponent(normalized)}&limit=${limit}`,
    schema: transactionMerchantsResponseSchema,
  })
}

/** What the account was charged, in its own currency, for an amount no exchange rate converts. */
export type ChargedAmount = Readonly<{ amount: string; currencyId: number }>

export type ManualTransactionDraft = Readonly<{
  accountId: number
  transactionDate: string
  transactionTypeId: number
  settlementAmount: string
  settlementCurrencyId: number
  charged?: ChargedAmount
  existingMerchantId?: number | null
  newMerchantName?: string
  categoryId?: number | null
  tagIds?: readonly number[]
  description?: string
  notes?: string
}>

export type ManualTransactionPayload = Readonly<{
  transactionDate: string
  transactionTypeId: string
  settlementAmount: string
  settlementCurrencyId: string
  originalAmount?: string
  originalCurrencyId?: string
  transactionMerchantId?: number
  transactionMerchantName?: string
  categoryId?: string
  tagIds?: readonly number[]
  description?: string
  notes?: string
}>

export type FrozenManualTransaction = Readonly<{
  accountId: number
  payload: ManualTransactionPayload
}>

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const unsignedPositiveAmount = z.string().trim().regex(/^(?:\d+\.?\d*|\.\d+)$/).refine((value) => {
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0
})

/**
 * The amounts to send: the one entered, or, when the person says what the account was charged,
 * that one with the entered amount beside it as the original.
 */
export function freezeAmounts(entered: Readonly<{ amount: string; currencyId: number }>, charged?: ChargedAmount) {
  const amount = unsignedPositiveAmount.parse(entered.amount)
  const currencyId = positiveId.parse(entered.currencyId)
  if (!charged) return { settlementAmount: amount, settlementCurrencyId: currencyId }
  return {
    settlementAmount: unsignedPositiveAmount.parse(charged.amount),
    settlementCurrencyId: positiveId.parse(charged.currencyId),
    originalAmount: amount,
    originalCurrencyId: String(currencyId),
  }
}

const todayDateOnly = (now: Date): string => {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const parsePastOrPresentDate = (value: string, now: Date): string => {
  const parsed = dateOnly.parse(value)
  const transactionDate = dateOnlyTransactionDate(parsed)
  if (transactionDate === null || parsed > todayDateOnly(now)) {
    throw new Error('Transaction date must be a real, nonfuture date.')
  }
  return transactionDate
}

/** Resolves form values into the exact mixed string/number API body and drops all deferred fields. */
export function freezeManualTransaction(draft: ManualTransactionDraft, now = new Date()): FrozenManualTransaction {
  const accountId = positiveId.parse(draft.accountId)
  const transactionTypeId = positiveId.parse(draft.transactionTypeId)
  const { settlementCurrencyId, ...amounts } = freezeAmounts({ amount: draft.settlementAmount, currencyId: draft.settlementCurrencyId }, draft.charged)
  const existingMerchantId = draft.existingMerchantId == null ? null : positiveId.parse(draft.existingMerchantId)
  const newMerchantName = draft.newMerchantName?.trim() ?? ''
  const merchant = existingMerchantId !== null
    ? { transactionMerchantId: existingMerchantId }
    : newMerchantName.length > 0
      ? { transactionMerchantName: boundedName.parse(newMerchantName) }
      : null
  if (!merchant) throw new Error('Choose an existing merchant or enter a new merchant name.')

  const categoryId = draft.categoryId == null ? null : positiveId.parse(draft.categoryId)
  const tagIds = freezeTagIds(draft.tagIds ?? [])
  const description = draft.description?.trim() ?? ''
  if (description.length > 500) throw new Error('Description is too long.')
  const notes = draft.notes?.trim() ?? ''
  if (notes.length > 1000) throw new Error('Note is too long.')

  return Object.freeze({
    accountId,
    payload: Object.freeze({
      transactionDate: parsePastOrPresentDate(draft.transactionDate, now),
      transactionTypeId: String(transactionTypeId),
      ...amounts,
      settlementCurrencyId: String(settlementCurrencyId),
      ...merchant,
      ...(categoryId === null ? {} : { categoryId: String(categoryId) }),
      // Only when there are tags, so a server without tag support never sees the field.
      ...(tagIds.length > 0 ? { tagIds } : {}),
      ...(description ? { description } : {}),
      ...(notes ? { notes } : {}),
    }),
  })
}

export function createManualTransactionEndpoint(accountId: number) {
  positiveId.parse(accountId)
  return keyedWriteEndpoint({
    method: 'POST',
    path: `/v1/account/${accountId}/transaction`,
    // Older servers can return an empty body. The save flow only needs confirmation.
    schema: z.object({ possibleDuplicate: z.boolean() }).optional().transform(() => undefined),
  })
}

const OUTGOING_TYPES = new Set(['atm', 'card_payment', 'fee', 'fees', 'loan', 'payment', 'transfer_out'])
export const transactionDirection = (typeName: string): 'debit' | 'credit' => (
  OUTGOING_TYPES.has(typeName.toLocaleLowerCase('en-US')) ? 'debit' : 'credit'
)
