import type { Account } from '@entity/Account';
import type { AppuserTenant } from '@entity/AppuserTenant';
import type { Currency } from '@entity/Currency';
import { memberServesAccount } from '@service/enable-banking/account-standby.service';

/**
 * Whose figures a sync writes on an account: the person its rows are stored for
 * (`Transaction.appuserKey`) and categorized for, and the currency its converted amounts are in.
 *
 * That is the account's owner, not the member whose bank connection syncs it. The two differ when
 * two members linked the same bank account and the partner's connection serves it
 * (`enable-banking/account-standby.service.ts`): what the sync stores is then what the owner's own
 * connection would have stored.
 */
export interface AccountHolder extends Pick<AppuserTenant, 'appuserKey' | 'tenantKey'> { currencyKey: Currency }

/** What `accountHolder` reads on an account. */
export const ACCOUNT_HOLDER_POPULATE = ['accountOwnerAppuserKey.currencyKey', 'currencyKey'] as const;

/**
 * The holder of an account that `member`'s connection syncs. An account whose owner was deleted is
 * kept in its own currency everywhere (`mapAccountSummary`, `balance-series.service.ts`), so it is
 * here too, and its rows are stored for the member who syncs it: a row needs a person to be audited.
 */
export function accountHolder(account: Account, member: AppuserTenant): AccountHolder {
  const { appuserKey, tenantKey } = member;
  const owner = account.accountOwnerAppuserKey;
  if (!owner) return { appuserKey, currencyKey: account.currencyKey, tenantKey };
  if (owner.appuserKey === appuserKey.appuserKey) return { appuserKey, currencyKey: appuserKey.currencyKey, tenantKey };
  return { appuserKey: owner, currencyKey: owner.currencyKey, tenantKey };
}

export function isOwnedBy(account: Account, member: AppuserTenant): boolean {
  return account.accountOwnerAppuserKey?.appuserKey === member.appuserKey.appuserKey;
}

/**
 * Whether `member`'s connection may sync this account of its own: theirs, or one they still see. An
 * account made private to them leaves their connection (`releaseAccountsFromLostAccess`), but a sync
 * already running, or a move made at the same moment, can still find it there.
 */
export async function memberMaySync(em: Parameters<typeof memberServesAccount>[0], account: Account, member: AppuserTenant): Promise<boolean> {
  return isOwnedBy(account, member) || memberServesAccount(em, account, member.appuserKey.appuserKey);
}
