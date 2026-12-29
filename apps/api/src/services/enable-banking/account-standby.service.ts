import type { EntityManager as CoreEntityManager } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { Account } from '@entity/Account';
import { AccountShare } from '@entity/AccountShare';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import { AppuserTenant } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { enableBankingConsentOf } from '@service/enable-banking/enable-banking-consent';
import { endRowsOnAccountBalance } from '@service/transaction/balance-chain.service';
import { endBankWaits } from '@service/transaction/bank-wait.service';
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
 *   hashed with it (`legacyStableIdAccountId`), as a Reconnect does. The connection it leaves is kept
 *   as a standby too, so it can move back. A row the bank names by another `entry_reference` through
 *   the other session is found by its content and re-keyed (`account-initial-sync-transaction.service.ts`,
 *   `findByContent`), so nothing is stored twice.
 * - A sync through the partner's connection finds the account there and keeps its owner, name, shares
 *   and privacy; what it stores is in the owner's name and currency (`bank-sync/account-holder.ts`).
 * - It stays there until its owner reconnects: their Reconnect matches the account by IBAN and moves
 *   it back (`createInitialEnableBankingAccounts`).
 *
 * A connection serves the account only while its member still sees the account and is still an active
 * member of the household. When they stop (a share removed, the account made private to them, the member
 * leaving), their standby rows go, and an account that sits on their connection moves back to its
 * owner's when that one is live, or is left on its owner's ended one, unsynced, until they reconnect.
 *
 * Every move is a conditional update on the connection the account had when it was read, so a move
 * never overwrites one made meanwhile (an owner's Reconnect, another scan).
 */

interface EntityManagerLike {
  create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>, options?: Record<string, unknown>): T;
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
  flush(): Promise<void>;
  nativeDelete(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
  nativeUpdate(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
}

const keyOf = (value: unknown, field: string): number | undefined => {
  if (typeof value === 'number') return value;
  const key = (value as null | Record<string, unknown> | undefined)?.[field];
  return typeof key === 'number' ? key : undefined;
};

const connectionKeyOf = (account: Account) => keyOf(account.enableBankingConnectionKey, 'enableBankingConnectionKey');

/** Whether a connection can sync now: not removed, linked, and its consent not ended. */
export function isLiveConnection(connection: EnableBankingConnection | null | undefined, now = new Date()): boolean {
  if (!connection || connection.deletedAt || connection.status !== EnableBankingConnectionStatus.LINKED) return false;
  const { state } = enableBankingConsentOf(connection, now);
  return state === 'active' || state === 'expiring';
}

async function connectionOf(em: EntityManagerLike, key: number | undefined): Promise<EnableBankingConnection | null> {
  return key === undefined ? null : em.findOne(EnableBankingConnection, { enableBankingConnectionKey: key }, { filters: false });
}

/** Records that `connection` can serve the account as `accountId`, once. */
async function recordStandby(em: EntityManagerLike, account: Account, connection: EnableBankingConnection, accountId: string): Promise<void> {
  if (await em.findOne(AccountStandbyConnection, { accountId, enableBankingConnectionKey: connection.enableBankingConnectionKey }, { filters: false })) return;
  em.create(AccountStandbyConnection, {
    accountId,
    accountKey: account,
    appuserKey: connection.appuserKey,
    enableBankingConnectionKey: connection,
    tenantKey: account.tenantKey,
  }, { partial: true });
  await em.flush();
}

/**
 * Puts the account on `connection` under that session's `uid`, only while it is still on the
 * connection and `uid` it was read with. The connection it leaves stands by, so it can come back.
 * True when it moved.
 */
export interface ServeResult {
  /** The account's own connection before, when the account moved off it. */
  movedFrom?: EnableBankingConnection | null;
  outcome: 'moved' | 'standby';
}

export async function moveAccountTo(em: EntityManagerLike, account: Account, connection: EnableBankingConnection | null, accountId: null | string): Promise<boolean> {
  const fromKey = connectionKeyOf(account);
  const fromAccountId = account.accountId ?? null;
  if (connection && fromKey === connection.enableBankingConnectionKey) return false;
  const changes: Record<string, unknown> = {
    accountId: accountId ?? fromAccountId,
    bankConnectionKey: connection ? keyOf(connection.bankConnectionKey, 'bankConnectionKey') ?? null : null,
    enableBankingConnectionKey: connection?.enableBankingConnectionKey ?? null,
  };
  if (accountId && fromAccountId && fromAccountId !== accountId && !account.legacyStableIdAccountId) changes['legacyStableIdAccountId'] = fromAccountId;
  const moved = await em.nativeUpdate(
    Account,
    { accountId: fromAccountId, accountKey: account.accountKey, enableBankingConnectionKey: fromKey ?? null },
    changes,
    { filters: false },
  );
  if (moved === 0) {
    logger.info({ accountKey: account.accountKey }, 'Account moved by someone else meanwhile; left where it is');
    return false;
  }
  const from = await connectionOf(em, fromKey);
  if (from && !from.deletedAt && fromAccountId) await recordStandby(em, account, from, fromAccountId);
  return true;
}

/**
 * `connection` (a member's, whose session shares the account as `accountId`) serves `account` from
 * now on: recorded as a standby, and the account moves onto it at once when its own connection is not
 * live. Flushes.
 */
export async function serveAccountFrom(em: EntityManagerLike, account: Account, connection: EnableBankingConnection, accountId: string, now = new Date()): Promise<ServeResult> {
  await recordStandby(em, account, connection, accountId);
  const own = await connectionOf(em, connectionKeyOf(account));
  if (connectionKeyOf(account) === connection.enableBankingConnectionKey || isLiveConnection(own, now) || !isLiveConnection(connection, now)) return { outcome: 'standby' };
  if (!await moveAccountTo(em, account, connection, accountId)) return { outcome: 'standby' };
  logger.info({ accountKey: account.accountKey, enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Account moved onto another member\'s connection: its own was not live');
  return { movedFrom: own, outcome: 'moved' };
}

/** Whether `member` still sees the account and is still an active member of its household. */
export async function memberServesAccount(em: Pick<EntityManagerLike, 'findOne'>, account: Account, appuserKey: number): Promise<boolean> {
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
  const own = standby ? null : await connectionOf(em, connectionKeyOf(account));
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
 * Of the account's standby rows (other than on `except`), the one it should move to: a live connection
 * whose member still serves it, its owner's first. With `orOwners`, the owner's connection even when
 * it is not live (the account then waits there, unsynced, for their Reconnect).
 */
async function standbyToMoveTo(em: EntityManagerLike, account: Account, except: readonly number[], now: Date, orOwners = false): Promise<AccountStandbyConnection | null> {
  const rows = await em.find(AccountStandbyConnection, { accountKey: account.accountKey }, { filters: false, orderBy: { accountStandbyConnectionKey: 'asc' }, populate: ['enableBankingConnectionKey'] });
  const owner = keyOf(account.accountOwnerAppuserKey, 'appuserKey');
  const candidates = rows
    .filter((row) => !except.includes(row.enableBankingConnectionKey.enableBankingConnectionKey) && !row.enableBankingConnectionKey.deletedAt)
    .sort((a, b) => Number(keyOf(b.appuserKey, 'appuserKey') === owner) - Number(keyOf(a.appuserKey, 'appuserKey') === owner));
  for (const row of candidates) {
    if (isLiveConnection(row.enableBankingConnectionKey, now) && await memberServesAccount(em, account, keyOf(row.appuserKey, 'appuserKey') ?? 0)) return row;
  }
  return orOwners ? candidates.find((row) => keyOf(row.appuserKey, 'appuserKey') === owner) ?? null : null;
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
    { filters: false, orderBy: { accountStandbyConnectionKey: 'asc' }, populate: ['accountKey'] },
  );
  const accounts = new Map(rows.map((row) => [row.accountKey.accountKey, row.accountKey]));
  let moved = 0;
  for (const account of accounts.values()) {
    const ownKey = connectionKeyOf(account);
    if (isLiveConnection(await connectionOf(em, ownKey), now)) continue;
    const target = await standbyToMoveTo(em, account, ownKey === undefined ? [] : [ownKey], now);
    if (target && await moveAccountTo(em, account, target.enableBankingConnectionKey, target.accountId)) moved += 1;
  }
  if (moved > 0) logger.info({ moved }, 'Accounts whose connection ended moved onto another member\'s live connection');
  return moved;
}

/**
 * After a change of who sees `accountKeys` (shares replaced, the account made private): the members
 * who no longer see an account stop serving it. Their standby rows go, and an account that sits on a
 * connection of theirs moves to another live one that serves it (its owner's first), or back onto its
 * owner's ended one, unsynced until they reconnect, or, with neither, off any connection. Its balance
 * then follows its transactions. Call it in a transaction, with the account's changes flushed.
 */
export async function releaseAccountsFromLostAccess(em: CoreEntityManager & EntityManagerLike, accountKeys: readonly number[], now = new Date()): Promise<void> {
  for (const accountKey of new Set(accountKeys)) {
    const account = await em.findOne(Account, { accountKey, deletedAt: null }, { filters: false });
    if (!account) continue;
    const rows = await em.find(AccountStandbyConnection, { accountKey }, { filters: false, populate: ['enableBankingConnectionKey'] });
    const lost = new Set<number>();
    for (const row of rows) {
      const member = keyOf(row.appuserKey, 'appuserKey') ?? 0;
      if (!await memberServesAccount(em, account, member)) lost.add(row.enableBankingConnectionKey.enableBankingConnectionKey);
    }
    const own = await connectionOf(em, connectionKeyOf(account));
    const ownMember = keyOf(own?.appuserKey, 'appuserKey');
    if (own && ownMember !== undefined && !await memberServesAccount(em, account, ownMember)) lost.add(own.enableBankingConnectionKey);
    if (lost.size === 0) continue;
    // Their connection is live: the account must leave it, even to no connection at all.
    const unlinked = own && lost.has(own.enableBankingConnectionKey) && await moveOff(em, account, [...lost], now, { detach: true }) === 'unlinked';
    await em.nativeDelete(AccountStandbyConnection, { accountKey, enableBankingConnectionKey: { $in: [...lost] } }, { filters: false });
    // Left with no connection, what was typed on it waits for no bank and joins its balances.
    const tenantKey = keyOf(account.tenantKey, 'tenantKey');
    if (tenantKey !== undefined) await endBankWaits(em, tenantKey, [accountKey]);
    // Last: it reads the account's rows as they are left.
    if (unlinked) await openOnItsRows(em, accountKey);
  }
}

/**
 * An account that has just lost its bank link opens on what it held before its oldest row, so that its
 * opening balance plus its rows is the balance the bank last gave. What it opened on as a bank account
 * (the bank's first balance, or a figure a person stated before linking it) says nothing about that.
 *
 * Taking it off its connection updated its row, which holds the account until this transaction commits:
 * it is read again, not locked again (`transaction-lock.ts`).
 */
async function openOnItsRows(em: EntityManagerLike, accountKey: number): Promise<void> {
  const account = await em.findOne(Account, { accountKey }, { filters: false, refresh: true });
  if (account?.balance == null) return;
  account.openingBalanceStatedAt = undefined;
  await endRowsOnAccountBalance(em, account, { $ne: null });
}

/**
 * Moves the account off `leaving` connections: onto a live one that serves it, else onto its owner's.
 * With neither, `detach` takes it off any connection (`unlinked`); otherwise it stays where it is (a
 * removed connection syncs nothing).
 */
async function moveOff(em: EntityManagerLike, account: Account, leaving: readonly number[], now: Date, options: { detach?: boolean } = {}): Promise<'moved' | 'stayed' | 'unlinked'> {
  const target = await standbyToMoveTo(em, account, leaving, now, true);
  if (!target && !options.detach) {
    logger.warn({ accountKey: account.accountKey }, 'Account sits on a removed connection and no other serves it; it waits unsynced for its owner to reconnect');
    return 'stayed';
  }
  const moved = await moveAccountTo(em, account, target?.enableBankingConnectionKey ?? null, target?.accountId ?? null);
  if (!moved) return 'stayed';
  const live = target ? isLiveConnection(target.enableBankingConnectionKey, now) : false;
  if (live) logger.info({ accountKey: account.accountKey }, 'Account moved back off a connection whose member no longer serves it');
  else logger.warn({ accountKey: account.accountKey }, 'Account moved off a connection whose member no longer serves it; it waits unsynced for its owner to reconnect');
  return target ? 'moved' : 'unlinked';
}

/**
 * Forgets what removed connections held back or served: their undecided offers (which carry the
 * bank's IBAN), their unanswered card questions, and their standby rows. An account that sits on one of them, and that another live
 * connection serves, moves there; one only its owner's ended connection serves moves back onto it.
 * Called wherever an Enable Banking connection is soft-deleted.
 */
export async function forgetConnectionLinks(em: EntityManagerLike, connectionKeys: readonly number[], now = new Date()): Promise<void> {
  const keys = [...new Set(connectionKeys)];
  if (keys.length === 0) return;
  const served = await em.find(AccountStandbyConnection, { enableBankingConnectionKey: { $in: keys } }, { filters: false, populate: ['accountKey'] });
  for (const account of new Map(served.map((row) => [row.accountKey.accountKey, row.accountKey])).values()) {
    if (!account.deletedAt && keys.includes(connectionKeyOf(account) ?? -1)) await moveOff(em, account, keys, now);
  }
  await em.nativeDelete(ExistingAccountOffer, { enableBankingConnectionKey: { $in: keys } }, { filters: false });
  await em.nativeDelete(ReconnectCardQuestion, { enableBankingConnectionKey: { $in: keys } }, { filters: false });
  await em.nativeDelete(AccountStandbyConnection, { enableBankingConnectionKey: { $in: keys } }, { filters: false });
}
