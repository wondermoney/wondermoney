export const accountsKey = (epochId: number) => ['accounts', epochId] as const
export const accountKey = (epochId: number, accountId: number) => (
  ['account', epochId, accountId] as const
)
export const accountFamilyKey = (epochId: number) => ['account', epochId] as const
export const accountForecastKey = (epochId: number, accountId: number, days: number) => (
  ['account', epochId, accountId, 'forecast', days] as const
)
export const accountCurrenciesKey = (epochId: number) => ['account-create', epochId, 'currencies'] as const
export const accountInstitutionsKey = (epochId: number) => ['account-create', epochId, 'institutions'] as const
export const offlineAccountCreateGuardKey = (epochId: number) => ['account-create', epochId, 'unknown-outcome'] as const
export const accountCreditCardStatementsKey = (epochId: number, accountId: number) => (
  ['account', epochId, accountId, 'credit-card-statements'] as const
)
/**
 * Home's credit cards, for everyone or one member (or Shared). Under the account family, so what
 * refreshes the accounts after a transaction changes refreshes these too.
 */
export const creditCardSummariesKey = (epochId: number, member?: string) => (
  ['account', epochId, 'credit-card-summaries', member ?? 'all'] as const
)
/** Every member's credit cards on Home, for invalidation. */
export const creditCardSummariesRootKey = (epochId: number) => ['account', epochId, 'credit-card-summaries'] as const
export const accountCreditCardStatementDetailKey = (epochId: number, accountId: number, statementDate: string) => (
  ['account', epochId, accountId, 'credit-card-statement', statementDate] as const
)
/** What part of an account each member owns. */
export const accountOwnershipKey = (epochId: number, accountId: number) => (
  ['account', epochId, accountId, 'ownership'] as const
)
/** Who an account is shared with (#95). Under the account's family, so a sign-out or epoch change drops it too. */
export const accountSharesKey = (epochId: number, accountId: number) => (
  ['account', epochId, accountId, 'shares'] as const
)
