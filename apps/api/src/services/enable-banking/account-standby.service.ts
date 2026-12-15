import type { EntityManager } from '@mikro-orm/postgresql';

import { Account } from '@entity/Account';
import { AccountShare } from '@entity/AccountShare';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import { AppuserTenant } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { enableBankingConsentOf } from '@service/enable-banking/enable-banking-consent';
import logger from '@utils/logger';

/**
 * One account, two members' bank connections. When two people who hold a bank account together
 * have both linked it, and the second chose to use the household's account, the second member's
 * connection serves the account too (`AccountStandbyConnection`):
 *
 * - The account syncs through **one** connection at a time, its own (`Account.enableBankingConnectionKey`
 *   and `bankConnectionKey`, which the scheduler and the sync read), so no cycle fetches it twice.
 * - While that connection is live (linked, consent not ended), the other one stands by.
 * - When it is not (removed, expired, ended by the bank, never linked), the account moves onto a live
 *   standby connection: same account row, the new session's `uid`, the old `uid` kept for the rows
 *   hashed with it (`legacyStableIdAccountId`), as a Reconnect does. Rows keep their identity
 *   (`entry_reference`, or a content hash keyed on the account), so nothing is stored twice.
 * - It stays there until its owner reconnects: their Reconnect matches the account by IBAN and moves
 *   it back (`createInitialEnableBankingAccounts`), and the standby row, still there, stands by again.
 *
 * A standby connection serves the account only while its member still sees the account and is still
 * an active member of the household.
 */

interface EntityManagerLike {
  create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>, options?: Record<string, unknown>): T;
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
  flush(): Promise<void>;
}

const keyOf = (value: unknown, field: string): number | undefined => {
  if (typeof value === 'number') return value;
  const key = (value as null | Record<string, unknown> | undefined)?.[field];
  return typeof key === 'number' ? key : undefined;
};

/** Whether a connection can sync now: not removed, linked, and its consent not ended. */
export function isLiveConnection(connection: EnableBankingConnection | null | undefined, now = new Date()): boolean {
  if (!connection || connection.deletedAt || connection.status !== EnableBankingConnectionStatus.LINKED) return false;
  const { state } = enableBankingConsentOf(connection, now);
  return state === 'active' || state === 'expiring';
}

/** Puts the account on `connection`: it syncs through it from now on, under that session's `uid`. */
export interface ServeResult {
  /** The account's own connection before, when the account moved off it. */
  movedFrom?: EnableBankingConnection | null;
  outcome: 'moved' | 'standby';
}

function moveAccountTo(account: Account, connection: EnableBankingConnection, accountId: string): void {
  if (account.accountId && account.accountId !== accountId) account.legacyStableIdAccountId ??= account.accountId;
  account.accountId = accountId;
  account.enableBankingConnectionKey = connection;
  if (connection.bankConnectionKey) account.bankConnectionKey = connection.bankConnectionKey;
}

async function ownConnectionOf(em: EntityManagerLike, account: Account): Promise<EnableBankingConnection | null> {
  const key = keyOf(account.enableBankingConnectionKey, 'enableBankingConnectionKey');
  return key === undefined ? null : em.findOne(EnableBankingConnection, { enableBankingConnectionKey: key }, { filters: false });
}

/**
 * `connection` (a member's, whose session shares the account as `accountId`) serves `account` from
 * now on: recorded as a standby, and the account moves onto it at once when its own connection is not
 * live. Flushes.
 */
export async function serveAccountFrom(em: EntityManagerLike, account: Account, connection: EnableBankingConnection, accountId: string, now = new Date()): Promise<ServeResult> {
  const connectionKey = connection.enableBankingConnectionKey;
  const existing = await em.findOne(AccountStandbyConnection, { accountId, enableBankingConnectionKey: connectionKey }, { filters: false });
  if (!existing) {
    em.create(AccountStandbyConnection, {
      accountId,
      accountKey: account,
      appuserKey: connection.appuserKey,
      enableBankingConnectionKey: connection,
      tenantKey: account.tenantKey,
    }, { partial: true });
  }
  const own = await ownConnectionOf(em, account);
  if (keyOf(own, 'enableBankingConnectionKey') === connectionKey || isLiveConnection(own, now) || !isLiveConnection(connection, now)) {
    await em.flush();
    return { outcome: 'standby' };
  }
  moveAccountTo(account, connection, accountId);
  await em.flush();
  logger.info({ accountKey: account.accountKey, enableBankingConnectionKey: connectionKey }, 'Account moved onto another member\'s connection: its own was not live');
  return { movedFrom: own, outcome: 'moved' };
}

/** Whether `member` still sees the account and is still an active member of its household. */
export async function memberServesAccount(em: EntityManagerLike, account: Account, appuserKey: number): Promise<boolean> {
  const tenantKey = keyOf(account.tenantKey, 'tenantKey');
  if (tenantKey === undefined) return false;
  if (!await em.findOne(AppuserTenant, { appuserKey, deletedAt: null, recordActive: true, tenantKey }, { filters: false })) return false;
  if (keyOf(account.accountOwnerAppuserKey, 'appuserKey') === appuserKey || !account.isPrivate) return true;
  return (await em.findOne(AccountShare, { accountKey: account.accountKey, appuserKey, deletedAt: null }, { filters: false })) !== null;
}

/**
 * Whether `member` already chose to use this household account (a connection of theirs serves it,
 * or it syncs through one), and still sees it: a later link of theirs that shares it again
 * (a Reconnect) serves it without asking again.
 */
export async function memberChoseAccount(em: EntityManagerLike, account: Account, appuserKey: number): Promise<boolean> {
  const standby = await em.findOne(AccountStandbyConnection, { accountKey: account.accountKey, appuserKey }, { filters: false });
  const own = standby ? null : await ownConnectionOf(em, account);
  if (!standby && keyOf(own?.appuserKey, 'appuserKey') !== appuserKey) return false;
  return memberServesAccount(em, account, appuserKey);
}

/** The member's other connections that serve this account and are no longer live, for retiring once emptied. */
export async function endedStandbysOf(em: EntityManagerLike, account: Account, appuserKey: number, except: number, now = new Date()): Promise<number[]> {
  const rows = await em.find(AccountStandbyConnection, { accountKey: account.accountKey, appuserKey }, { filters: false, populate: ['enableBankingConnectionKey'] });
  return rows
    .map((row) => row.enableBankingConnectionKey)
    .filter((connection) => connection.enableBankingConnectionKey !== except && !isLiveConnection(connection, now))
    .map((connection) => connection.enableBankingConnectionKey);
}

/**
 * Moves every account whose own connection is not live onto a live standby connection, if one
 * serves it. Run before the scheduler picks the connections to sync, so each account is fetched
 * through one connection per cycle. A system pass over every household; each account stays in its own.
 */
export async function promoteStandbyConnections(em: EntityManager, now = new Date()): Promise<number> {
  const rows = await em.find(
    AccountStandbyConnection,
    { accountKey: { closed: false, deletedAt: null }, enableBankingConnectionKey: { deletedAt: null, status: EnableBankingConnectionStatus.LINKED } },
    { filters: false, orderBy: { accountStandbyConnectionKey: 'asc' }, populate: ['accountKey', 'enableBankingConnectionKey'] },
  );
  const byAccount = new Map<number, AccountStandbyConnection[]>();
  for (const row of rows) byAccount.set(row.accountKey.accountKey, [...(byAccount.get(row.accountKey.accountKey) ?? []), row]);
  let moved = 0;
  for (const standbys of byAccount.values()) {
    const account = standbys[0]?.accountKey;
    if (!account) continue;
    const own = await ownConnectionOf(em, account);
    if (isLiveConnection(own, now)) continue;
    for (const standby of standbys) {
      const connection = standby.enableBankingConnectionKey;
      if (!isLiveConnection(connection, now) || connection.enableBankingConnectionKey === keyOf(own, 'enableBankingConnectionKey')) continue;
      if (!await memberServesAccount(em, account, keyOf(standby.appuserKey, 'appuserKey') ?? 0)) continue;
      moveAccountTo(account, connection, standby.accountId);
      moved += 1;
      break;
    }
  }
  if (moved > 0) {
    await em.flush();
    logger.info({ moved }, 'Accounts whose connection ended moved onto another member\'s live connection');
  }
  return moved;
}

/**
 * Forgets what removed connections held back or served: their undecided offers (which carry the
 * bank's IBAN) and their standby rows. Called wherever an Enable Banking connection is soft-deleted.
 */
export async function forgetConnectionLinks(
  em: { nativeDelete(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<number> },
  connectionKeys: readonly number[],
): Promise<void> {
  const keys = [...new Set(connectionKeys)];
  if (keys.length === 0) return;
  await em.nativeDelete(ExistingAccountOffer, { enableBankingConnectionKey: { $in: keys } }, { filters: false });
  await em.nativeDelete(AccountStandbyConnection, { enableBankingConnectionKey: { $in: keys } }, { filters: false });
}
