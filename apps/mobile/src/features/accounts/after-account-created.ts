import type { Href } from 'expo-router'

/** The search parameter value that sends a new manual account on to the statement import. */
export const THEN_IMPORT = 'import'

/** Where importing a statement starts with no account to put it in. */
export const IMPORT_FIRST_ACCOUNT_HREF = `/accounts/create?then=${THEN_IMPORT}`

/**
 * Where a new manual account leads: the statement import when the person came to import one
 * (`then=import`: Home's or onboarding's "Import a statement" with no account to import into),
 * on the new account when it is known; otherwise the account's own page, which offers its first
 * transactions (a statement to import, or one to add); otherwise `fallback`. A statement goes into
 * an account, so the account comes first.
 */
export function afterAccountCreated(then: string | string[] | undefined, fallback: string, accountKey: number | null = null): Href {
  const value = Array.isArray(then) ? then[0] : then
  // The card switch and statement dates belong to the account editor.
  if (value === 'card' && accountKey !== null) {
    return { pathname: '/accounts/[accountId]/edit', params: { accountId: String(accountKey) } } as Href
  }
  if (value === THEN_IMPORT) {
    return (accountKey === null ? '/accounts/transactions/import' : { pathname: '/accounts/transactions/import', params: { accountId: String(accountKey) } }) as Href
  }
  return (accountKey === null ? fallback : { pathname: '/accounts/[accountId]', params: { accountId: String(accountKey) } }) as Href
}

/**
 * The account a create just added, from the account list before and after it: creating a manual
 * account answers no body. Only the one account the list did not have before counts; a list not
 * read before counts as empty. No new account, or more than one (another member added one
 * meanwhile, or the household already had accounts the list never showed), finds none rather
 * than guess, and the screen goes where it would have without it.
 */
export function createdAccountKey(before: readonly { accountKey: number }[] | undefined, after: readonly { accountKey: number }[] | undefined): number | null {
  const known = new Set((before ?? []).map((account) => account.accountKey))
  const created = (after ?? []).filter((account) => !known.has(account.accountKey))
  return created.length === 1 ? created[0]!.accountKey : null
}
