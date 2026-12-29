import type { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import type { Currency } from '@entity/Currency';
import { memberServesAccount } from '@service/enable-banking/account-standby.service';

type Lookup = Parameters<typeof memberServesAccount>[0];

/**
 * Whose figures a sync writes on an account: the person its rows are stored for
 * (`Transaction.appuserKey`), and the currency its converted amounts are in.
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
export async function memberMaySync(em: Lookup, account: Account, member: AppuserTenant): Promise<boolean> {
  return isOwnedBy(account, member) || memberServesAccount(em, account, member.appuserKey.appuserKey);
}

/**
 * Whose learned categories a synced account's new rows get: the holder's, as their own connection's
 * sync would give them. An owner who has left the household teaches it nothing more, so their
 * account's rows get those of the member who syncs it.
 */
export async function categorizingMember(em: Lookup, { appuserKey, tenantKey }: AccountHolder, member: AppuserTenant): Promise<Appuser> {
  if (appuserKey.appuserKey === member.appuserKey.appuserKey) return appuserKey;
  const membership = await em.findOne(AppuserTenant, { appuserKey: appuserKey.appuserKey, deletedAt: null, recordActive: true, tenantKey: tenantKey.tenantKey }, { filters: false });
  return membership ? appuserKey : member.appuserKey;
}

/**
 * Reads an account again in the middle of a sync, onto the entity itself. True when the sync may go
 * on with it: it is still on the connection it was on, under the same id, neither deleted nor
 * brought back meanwhile, and `member` may still sync it.
 */
export async function rereadForSync(em: Lookup & { refresh(entity: Account, options: { filters: false; populate: readonly ['accountTypeKey'] }): Promise<Account | null> }, account: Account, member: AppuserTenant): Promise<boolean> {
  const before = placeOf(account);
  const current = await em.refresh(account, { filters: false, populate: ['accountTypeKey'] });
  return current !== null && placeOf(current) === before && memberMaySync(em, current, member);
}

/** Where a sync finds an account. A connection just written on the entity is its key alone. */
function placeOf({ accountId, bankConnectionKey, deletedAt, enableBankingConnectionKey }: Account): string {
  const connection = bankConnectionKey as number | undefined | { bankConnectionKey: number };
  return JSON.stringify([accountId ?? null, (typeof connection === 'number' ? connection : connection?.bankConnectionKey) ?? null, enableBankingConnectionKey?.enableBankingConnectionKey ?? null, deletedAt != null]);
}
