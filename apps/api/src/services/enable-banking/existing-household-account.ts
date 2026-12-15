import { Account } from '@entity/Account';
import type { AccountFinancialInstitution } from '@entity/AccountFinancialInstitution';
import { AccountShare } from '@entity/AccountShare';
import { AppuserTenant } from '@entity/AppuserTenant';
import type { Currency } from '@entity/Currency';
import type { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer, type HeldSessionAccount } from '@entity/ExistingAccountOffer';

/**
 * Finding the account a member's bank link shares that is already in the household as another
 * member's (two people linking their joint account), and holding the link's copy back as an offer.
 * The choice itself is `existing-account-offer.service.ts`.
 */

interface EntityManagerLike {
  create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>, options?: Record<string, unknown>): T;
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
  flush(): Promise<void>;
}

/** The member a match is for: who links, in which household. */
export interface LinkingMember {
  appuserKey: number;
  tenantKey: number;
}

/** An IBAN as two sources may write it differently: spaces dropped, upper case. */
export function comparableIban(iban: null | string | undefined): string {
  return (iban ?? '').replace(/\s+/g, '').toUpperCase();
}

/**
 * Another member's account a session account stands for, or null: in the household, linked through
 * Enable Banking at the same bank, in the same currency (one IBAN can carry several currency pockets,
 * each its own account), with the same IBAN, open and not removed. It must be one the member may be
 * given ({@link mayBeOffered}). The oldest such account is offered. Explicit predicates on the
 * household, so another household's account is never a candidate whatever the context's filters.
 */
export async function findHouseholdAccountWithIban(
  em: EntityManagerLike,
  query: { currency: Currency; iban: string | undefined; institution: AccountFinancialInstitution; member: LinkingMember },
): Promise<Account | null> {
  const iban = comparableIban(query.iban);
  if (!iban) return null;
  const candidates = await em.find(Account, {
    accountFinancialInstitutionKey: query.institution,
    accountNumber: { $ne: null },
    accountOwnerAppuserKey: { $ne: query.member.appuserKey },
    closed: false,
    currencyKey: query.currency,
    deletedAt: null,
    enableBankingConnectionKey: { $ne: null },
    tenantKey: query.member.tenantKey,
  }, { filters: false, orderBy: { accountKey: 'asc' } });
  for (const candidate of candidates) {
    if (comparableIban(candidate.accountNumber) !== iban) continue;
    if (await mayBeOffered(em, candidate, query.member)) return candidate;
  }
  return null;
}

/**
 * Whether the member may be offered this account of another member: they see it already (shared with
 * the household, or a live share of theirs), or its owner is still an active member. A private
 * account of someone who left is seen by nobody new (`account-access.ts`), so it is never offered.
 */
export async function mayBeOffered(em: EntityManagerLike, account: Account, member: LinkingMember): Promise<boolean> {
  if (!account.isPrivate) return true;
  if (await em.findOne(AccountShare, { accountKey: account.accountKey, appuserKey: member.appuserKey, deletedAt: null }, { filters: false })) return true;
  const ownerKey = account.accountOwnerAppuserKey?.appuserKey;
  if (ownerKey === undefined) return false;
  return (await em.findOne(AppuserTenant, { appuserKey: ownerKey, deletedAt: null, recordActive: true, tenantKey: member.tenantKey }, { filters: false })) !== null;
}

/** Records the offer for a session account the link holds back; a repeated callback finds it already there. */
export async function holdSessionAccount(em: EntityManagerLike, connection: EnableBankingConnection, sessionAccount: HeldSessionAccount, account: Account): Promise<void> {
  const where = { accountId: sessionAccount.uid, enableBankingConnectionKey: connection.enableBankingConnectionKey };
  if (await em.findOne(ExistingAccountOffer, where, { filters: false })) return;
  const held: HeldSessionAccount = {
    ...(sessionAccount.account_id?.iban ? { account_id: { iban: sessionAccount.account_id.iban } } : {}),
    ...(sessionAccount.cash_account_type ? { cash_account_type: sessionAccount.cash_account_type } : {}),
    ...(sessionAccount.currency ? { currency: sessionAccount.currency } : {}),
    ...(sessionAccount.identification_hash ? { identification_hash: sessionAccount.identification_hash } : {}),
    ...(sessionAccount.name ? { name: sessionAccount.name } : {}),
    uid: sessionAccount.uid,
  };
  em.create(ExistingAccountOffer, {
    accountId: sessionAccount.uid,
    accountKey: account,
    appuserKey: connection.appuserKey,
    enableBankingConnectionKey: connection,
    sessionAccount: held,
    tenantKey: connection.tenantKey,
  }, { partial: true });
  await em.flush();
}
