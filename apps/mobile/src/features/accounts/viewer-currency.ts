import type { AccountsResponseDto } from './accounts-contract'

/**
 * The viewer's own currency, the default for something new they create (an expense group): what
 * `GET /v1/account` names, else, from an older API that does not, the owner currency of an account
 * the viewer owns. Never the first account's, which may belong to a member who keeps another
 * currency. Null when neither says, so the person picks one.
 */
export function viewerCurrencyCode(
  response: Pick<AccountsResponseDto, 'accounts' | 'currencyCode'> | undefined,
): string | null {
  return response?.currencyCode
    ?? response?.accounts.find((account) => account.isOwnedByViewer)?.accountOwnerAppuserKey.currencyKey.code
    ?? null
}
