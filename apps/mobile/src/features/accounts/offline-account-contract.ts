import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '@/lib/api/runtime-schema'
import { parseNumberInput } from '@/lib/formatters/decimal-input'

export const OFFLINE_ACCOUNT_BALANCE_MAX = 999_999_999_999

const positiveSafeId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)

export const accountCurrencySchema = z.object({
  currencyKey: positiveSafeId,
  code: z.string().regex(/^[A-Z]{3}$/),
  description: z.string().trim().min(1).max(255),
})

export const accountCurrenciesResponseSchema = z.object({
  currencies: z.array(accountCurrencySchema),
})

export const accountFinancialInstitutionSchema = z.object({
  accountFinancialInstitutionKey: positiveSafeId,
  displayName: z.string().trim().min(1).max(255).nullable().optional(),
  logoUrl: z.url().nullable().optional(),
})

export const accountFinancialInstitutionsResponseSchema = z.object({
  accountFinancialInstitutions: z.array(accountFinancialInstitutionSchema),
})

export const offlineAccountPayloadSchema = z.object({
  name: z.string().trim().min(1).max(100),
  currentBalance: z.number().finite().min(-OFFLINE_ACCOUNT_BALANCE_MAX).max(OFFLINE_ACCOUNT_BALANCE_MAX),
  currencyId: positiveSafeId,
  financialInstitutionId: positiveSafeId.optional(),
}).strict()

export type AccountCurrencyDto = z.infer<typeof accountCurrencySchema>
export type AccountFinancialInstitutionDto = z.infer<typeof accountFinancialInstitutionSchema>
export type OfflineAccountPayload = z.infer<typeof offlineAccountPayloadSchema>

export const accountCurrenciesEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account/currencies',
  schema: accountCurrenciesResponseSchema,
})

export const accountFinancialInstitutionsEndpoint = readEndpoint({
  method: 'GET',
  path: '/v1/account/financial-institutions',
  schema: accountFinancialInstitutionsResponseSchema,
})

export const createOfflineAccountEndpoint = writeEndpoint({
  method: 'POST',
  path: '/v1/account/offline',
  // The key is opt-in. Older servers acknowledge the write without returning it.
  schema: z.object({ accountKey: positiveSafeId }).optional(),
  successStatuses: [201],
})

/** The typed balance, read in the app's language; `null` unless it is a positive amount. */
export function parsePositiveDecimal(value: string, locale: string): number | null {
  const amount = parseNumberInput(value, locale)
  return amount !== null && amount > 0 && amount <= OFFLINE_ACCOUNT_BALANCE_MAX ? amount : null
}

/** An optional opening balance: blank starts at zero; debt may be negative. */
export function parseOpeningBalance(value: string, locale: string): number | null {
  if (value.trim() === '') return 0
  const amount = parseNumberInput(value, locale)
  return amount !== null && Math.abs(amount) <= OFFLINE_ACCOUNT_BALANCE_MAX ? amount : null
}

export type OfflineAccountField = 'name' | 'balance' | 'currency'

/** Institution isn't included — it's optional and chosen from a fixed list,
 * so there's no free-text way for a user to make it invalid. */
export function invalidOfflineAccountFields(
  name: string,
  balance: string,
  currencyId: number | null,
  currencies: readonly AccountCurrencyDto[],
  locale: string,
  quickAdd = false,
): ReadonlySet<OfflineAccountField> {
  const fields = new Set<OfflineAccountField>()
  if (name.trim().length === 0 || name.trim().length > 100) fields.add('name')
  if ((quickAdd ? parseOpeningBalance(balance, locale) : parsePositiveDecimal(balance, locale)) === null) fields.add('balance')
  if (currencyId === null || !currencies.some((item) => item.currencyKey === currencyId)) fields.add('currency')
  return fields
}
