import { type EntityManager, LockMode, UniqueConstraintViolationException } from '@mikro-orm/core';
import { transactionImport } from '@wondermoney/shared';

import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import { AppuserTenant } from '@entity/AppuserTenant';
import { BankConnection } from '@entity/BankConnection';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { isCardAccount } from '@service/bank-sync/synced-transaction-date';
import { lockTenant } from '@service/household/household-membership.service';
import { accountsOnConnections, endBankWaits } from '@service/transaction/bank-wait.service';
import { lockAccounts } from '@service/transaction/transaction-lock';
import { accountNameOrNull, bankAccountName } from '@utils/account-name';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';
import { ConflictError, InternalServerError } from '@utils/errors';
import logger from '@utils/logger';

import { endedStandbysOf, forgetConnectionLinks, memberChoseAccount, serveAccountFrom } from './account-standby.service';
import { findHouseholdAccountWithIban, holdSessionAccount } from './existing-household-account';
import { carriedQuestions, forgetQuestionsAbout, holdUnmatchedCard } from './reconnect-card-lookalike';

export interface ConfirmedBankAccountMigration {
  accountKey: number;
  historyThrough: null | string;
}

/**
 * The shape of one entry in Enable Banking's `POST /sessions` response `accounts[]`
 * array (confirmed against https://enablebanking.com/docs/api/reference/) — the ONLY place Enable
 * Banking hands back full account identity (IBAN, holder name, currency, and `uid`, the id used
 * for every later `/accounts/{uid}/...` call). There is no separate "list accounts" or "account
 * details" endpoint to re-fetch this from later, which is why `enable-banking-sync-adapter.ts`'s
 * `getDetails()`/`getMetadata()` read these fields back out of our own `Account` rows instead of
 * calling Enable Banking again — this function is what puts them there in the first place.
 */
export interface CreateInitialEnableBankingAccountsOptions {
  migration?: ReadonlyMap<string, ConfirmedBankAccountMigration>;
  /**
   * The person chose to add these session accounts as their own even though the household holds
   * them already (`existing-account-offer.service.ts`): no offer is made for them again.
   */
  separateCopy?: boolean;
  /**
   * The person's answer to the question a Reconnect asked about these session accounts
   * (`ReconnectCardQuestion`): the account they are, re-keyed as a Reconnect does, or `different`,
   * added as a new account without asking again.
   */
  reconnectCardAnswer?: 'different' | { account: Account };
}

export interface CreateInitialEnableBankingAccountsResult {
  accounts: Account[];
  /** Every account linked to this connection, including revived and reconnected ones. */
  accountsCreated: number;
  /** The accounts that did not exist before: new rows, not revived or reconnected ones. */
  accountsAdded: number;
  accountsSkipped: number;
  /** Earlier connections to the bank whose every account moved to this one, now soft-deleted. */
  connectionsRetired: number;
  /**
   * Session accounts held back because another member's account in the household has the same IBAN,
   * bank and currency: each waits as an `ExistingAccountOffer` for the person to choose.
   */
  offersHeld: number;
  /**
   * Session accounts without an IBAN held back because the connection the Reconnect renews holds
   * look-alikes none of them matched: each waits as a `ReconnectCardQuestion` for the person to say
   * whether it is one of them.
   */
  questionsHeld: number;
  skippedReasons: string[];
}

export interface EnableBankingSessionAccount {
  account_id?: { iban?: string };
  /** ISO 20022 cash account type; `CARD` marks a credit card. */
  cash_account_type?: string;
  currency?: string;
  /**
   * Enable Banking's hash of the account's identification, which it documents as usable for matching
   * accounts between sessions. Present for accounts without an IBAN too (cards).
   */
  identification_hash?: string;
  name?: string;
  uid?: string;
}

interface EntityManagerLike {
  count(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>): Promise<number>;
  create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>, options?: Record<string, unknown>): T;
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
  findOneOrFail<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>): Promise<T>;
  flush(): Promise<void>;
  nativeDelete(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
  nativeUpdate(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
  persist(entity: unknown): { flush(): Promise<void> };
  transactional<T>(callback: (em: EntityManager & EntityManagerLike) => Promise<T>): Promise<T>;
}

const DUPLICATE_ERROR_CODES = new Set(['23505']);

/**
 * Persists `Account` rows from a freshly-linked `EnableBankingConnection`'s session accounts.
 * Two things shape it:
 *
 * 1. This runs from `enableBankingCallback`, an **unauthenticated** provider redirect with no
 *    `req.user`/`req.tenant` — identity comes from `connection.appuserKey`/`.tenantKey` (the
 *    values `startBankConnection` captured at link-start time) instead.
 * 2. Enable Banking's session account (`uid`/`account_id.iban`/`name`/`currency`) carries no
 *    balance and no institution id of its own — the institution is the connection's own
 *    `aspspName`/`aspspCountry` (one connection == one bank), and balances are fetched later by
 *    the initial-sync job this function's caller enqueues, not here.
 *
 * Best-effort per account: a single account with an unresolvable currency is skipped (logged),
 * not fatal to the whole batch: there is no HTTP response to fail, and letting the rest of the
 * bank's accounts link is strictly better than aborting all of them over one bad row.
 *
 * **One household.** Accounts are created, revived and updated only in the connection's household,
 * and only while its owner is still an active member of it. An account the owner holds in another
 * household (one they left, when the bank reissues the same `uid`) stays there: it is skipped, never
 * moved, and a second row for the same `uid` and owner cannot exist.
 *
 * **Reconnecting.** Renewing a consent means a brand-new connection and session, and the bank may
 * give every account a new `uid`. Before creating an account, a session account is matched to an
 * existing *active* account of the same owner, household, bank and currency (by Enable Banking's
 * identification hash, its IBAN, or, for a card the bank sends without one, its name and type on the
 * connection the person chose to Reconnect, `reconnectsEnableBankingConnectionKey`), so
 * the user keeps the account row and its history (see {@link findReconnectedAccount}). The `uid` the
 * account had is kept (`legacyStableIdAccountId`) for the sync, which finds the id-less rows hashed
 * with it. An earlier connection whose every account moved over is then soft-deleted, so the
 * connections list does not keep showing the old consent with a "Reconnect" action. A session account
 * without an IBAN that matches nothing confidently, while the connection the Reconnect renews holds
 * accounts like it (same kind and currency, no IBAN, not taken by another account of this link,
 * whatever their names: the person may have renamed the card), is not added: it is held as a `ReconnectCardQuestion`, and the person says
 * whether it is one of them (`options.reconnectCardAnswer`). Otherwise it is created as a new account,
 * and when the connection holds other accounts of its kind (or, for a new connection, another one does)
 * the link says so in the log: merging two cards would mix their histories.
 *
 * **Another member's account.** A session account whose IBAN, bank and currency are already on
 * another member's account in the household (two people linking the account they hold together) is
 * not added: storing it twice would count every transaction twice. It is held as an
 * `ExistingAccountOffer`, and the person chooses to use the existing account or to add their own copy
 * on purpose (`options.separateCopy`).
 */
export async function createInitialEnableBankingAccounts(
  em: EntityManagerLike,
  connection: EnableBankingConnection,
  sessionAccounts: unknown[],
  options: CreateInitialEnableBankingAccountsOptions = {},
): Promise<CreateInitialEnableBankingAccountsResult> {
  if (!connection.tenantKey) {
    throw new InternalServerError('Enable Banking connection is missing tenant ownership; refusing to create accounts without a tenant');
  }
  const tenantKey = connection.tenantKey;
  const membership = await em.findOne(AppuserTenant, { appuserKey: connection.appuserKey, deletedAt: undefined, recordActive: true, tenantKey });
  if (!membership) {
    logger.warn({ enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Enable Banking link refused: the connection\'s owner is not an active member of its household');
    throw new ConflictError('Bank connection owner is not an active member of its household');
  }
  const household = { accountOwnerAppuserKey: connection.appuserKey, tenantKey };
  const owner = { appuserKey: primaryKeyOfAppuser(connection.appuserKey), tenantKey: primaryKeyOf(tenantKey) };

  const institutionId = buildEnableBankingInstitutionRecordId({ country: connection.aspspCountry, name: connection.aspspName });
  let institution = await em.findOne(AccountFinancialInstitution, { deletedAt: undefined, id: institutionId });
  if (!institution) {
    institution = em.create(AccountFinancialInstitution, {
      displayName: connection.aspspName,
      id: institutionId,
      name: connection.aspspName,
      provider: AccountFinancialInstitutionProvider.ENABLE_BANKING,
    });
    try {
      await em.persist(institution).flush();
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      institution = await em.findOneOrFail(AccountFinancialInstitution, { deletedAt: undefined, id: institutionId });
    }
  }

  const accounts: Account[] = [];
  const skippedReasons: string[] = [];
  // Accounts a session account keeps by its own `uid` are never another one's reconnect match.
  const claimedAccountKeys = await accountKeysKeptByUid(em, sessionAccounts as EnableBankingSessionAccount[], household);
  const previousConnectionKeys = new Set<number>();
  // How many session accounts without an IBAN look alike (`lookAlikeKey`): only a unique one is matched by name.
  const lookAlikes = new Map<string, number>();
  for (const raw of sessionAccounts) {
    const key = lookAlikeKey(raw as EnableBankingSessionAccount, connection.aspspName);
    if (key) lookAlikes.set(key, (lookAlikes.get(key) ?? 0) + 1);
  }
  let accountsAdded = 0;
  let offersHeld = 0;
  let questionsHeld = 0;
  const reconnects = await renewedConnectionKey(em, connection);
  const answer = options.reconnectCardAnswer;
  const answeredAccount = answer === undefined || answer === 'different' ? undefined : answer.account;
  // Cards matched to nothing on a Reconnect: asked about, or added, once every other session account
  // has taken its match, so a look-alike another card takes is not offered for this one.
  const unmatchedCards: { accountId: string; reconnect: ReconnectInput; sessionAccount: EnableBankingSessionAccount }[] = [];

  /** Links the session account to `existing`, or to a new account when there is none. */
  const linkAccount = async ({ accountId, existing, existingDeleted, reconnect, sessionAccount }: { accountId: string; existing: Account | null; existingDeleted: Account | null; reconnect: ReconnectInput; sessionAccount: EnableBankingSessionAccount }) => {
    const { card, currency, identificationHash, name: sessionName } = reconnect;
    const previousConnectionKey = existing?.enableBankingConnectionKey?.enableBankingConnectionKey;
    if (previousConnectionKey !== undefined && previousConnectionKey !== connection.enableBankingConnectionKey) previousConnectionKeys.add(previousConnectionKey);
    if (existing?.accountKey !== undefined) claimedAccountKeys.add(existing.accountKey);
    // A new account belongs to the connection's household; an existing one is already in it.
    const account = existing ?? em.create(Account, { accountId, tenantKey });
    // The sync finds the id-less rows hashed with the `uid` the account had before its first reconnect.
    if (account.accountId && account.accountId !== accountId) account.legacyStableIdAccountId ??= account.accountId;
    account.accountId = accountId;
    if (identificationHash) account.identificationHash = identificationHash;
    account.accountOwnerAppuserKey = connection.appuserKey;
    // A bank can send an empty name; the account is then named after the bank.
    if (sessionName && !accountNameOrNull(account.accountName)) account.accountName = sessionName;
    account.accountNumber ||= sessionAccount.account_id?.iban ?? undefined;
    account.currencyKey = currency;
    account.accountFinancialInstitutionKey = institution;
    account.enableBankingConnectionKey = connection;
    if (connection.bankConnectionKey) account.bankConnectionKey = connection.bankConnectionKey;
    // Enable Banking reports the ISO 20022 cash account type here, and only here: the session
    // response is the one place it hands back account identity. `CARD` is a credit card.
    if (card) {
      const creditCardType = await em.findOne(AccountType, { description: 'CREDIT_CARD' });
      if (creditCardType) account.accountTypeKey = creditCardType;
    }
    if (existingDeleted) existingDeleted.deletedAt = undefined;

    try {
      await em.persist(account).flush();
    } catch (error) {
      if (options.migration?.has(accountId)) throw error;
      if (!isUniqueConstraintError(error)) throw error;
      const reloaded = await em.findOne(Account, { accountId, ...household, deletedAt: undefined });
      if (!reloaded) throw error;
      reloaded.accountName = account.accountName;
      reloaded.accountNumber = account.accountNumber;
      reloaded.accountTypeKey = account.accountTypeKey;
      reloaded.identificationHash = account.identificationHash ?? reloaded.identificationHash;
      reloaded.currencyKey = account.currencyKey;
      reloaded.accountFinancialInstitutionKey = account.accountFinancialInstitutionKey;
      reloaded.enableBankingConnectionKey = account.enableBankingConnectionKey;
      reloaded.bankConnectionKey = account.bankConnectionKey;
      await em.persist(reloaded).flush();
      accounts.push(reloaded);
      return;
    }
    if (!existing) accountsAdded += 1;
    accounts.push(account);
  };

  for (const raw of sessionAccounts) {
    const sessionAccount = raw as EnableBankingSessionAccount;
    const accountId = sessionAccount.uid;
    if (!accountId) {
      skippedReasons.push('missing uid');
      logger.warn({}, 'Enable Banking session account missing uid — skipping');
      continue;
    }

    const currencyCode = sessionAccount.currency;
    const currency = currencyCode ? await em.findOne(Currency, { code: currencyCode }) : null;
    if (!currency) {
      skippedReasons.push(`unresolvable currency for ${accountId}`);
      logger.warn({ accountId, currencyCode }, 'Enable Banking session account has no resolvable currency — skipping');
      continue;
    }

    // Soft-delete revival + accountId/owner keying, then the reconnect match by IBAN, all within the
    // connection's household. A `uid` the owner holds in another household is left there. The account
    // the person answered this card is takes the place of all of them.
    const existingDeleted = answeredAccount ? null : await em.findOne(Account, { accountId, ...household, deletedAt: { $ne: null } });
    const existingById = answeredAccount ?? existingDeleted ?? await em.findOne(Account, { accountId, ...household, deletedAt: undefined });
    if (!existingById && await em.findOne(Account, { accountId, accountOwnerAppuserKey: connection.appuserKey, tenantKey: { $ne: primaryKeyOf(tenantKey) } }, { filters: false })) {
      skippedReasons.push(`account ${accountId} belongs to another household`);
      logger.warn({ accountId, enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Enable Banking session account is held by its owner in another household — skipping');
      continue;
    }
    const card = sessionAccount.cash_account_type === 'CARD';
    const identificationHash = sessionAccount.identification_hash?.trim() || undefined;
    const sessionName = bankAccountName(sessionAccount.name, connection.aspspName);
    const lookAlike = lookAlikeKey(sessionAccount, connection.aspspName);
    const reconnect = { card, claimedAccountKeys, connection, currency, iban: sessionAccount.account_id?.iban, identificationHash, institution, name: sessionName, reconnects, tenantKey, uniqueInSession: answer !== 'different' && lookAlike !== undefined && lookAlikes.get(lookAlike) === 1 };
    const migration = options.migration?.get(accountId);
    let existingActive = existingById;
    if (migration) {
      if (existingById && existingById.accountKey !== migration.accountKey) throw new ConflictError('This bank account is already connected');
      const original = await em.findOne(Account, {
        ...household,
        accountKey: migration.accountKey,
        closed: false,
        currencyKey: currency,
        deletedAt: null,
        enableBankingConnectionKey: null,
        nordigenRequisitionKey: { $ne: null },
      });
      if (!original || (claimedAccountKeys.has(original.accountKey) && original.accountKey !== existingById?.accountKey)) throw new ConflictError('The selected GoCardless account is no longer available');
      original.legacyBankHistoryThrough = migration.historyThrough;
      original.nordigenRequisitionKey = undefined;
      original.bankUnavailableSince = undefined;
      original.accountNumber = transactionImport.normalizeIban(sessionAccount.account_id?.iban) ?? original.accountNumber;
      original.historyWindowDays = undefined;
      original.transactionsRefreshedAt = undefined;
      existingActive = original;
    } else existingActive ??= await findReconnectedAccount(em, reconnect);
    if (!existingActive && !options.separateCopy) {
      const member = owner;
      const householdAccount = await findHouseholdAccountWithIban(em, { currency, iban: sessionAccount.account_id?.iban, institution, member });
      // The member chose this account before (an earlier connection of theirs serves it, as after a
      // Reconnect): this connection serves it too, without asking again.
      if (householdAccount && await memberChoseAccount(em, householdAccount, member.appuserKey)) {
        for (const ended of await endedStandbysOf(em, householdAccount, member.appuserKey, connection.enableBankingConnectionKey)) previousConnectionKeys.add(ended);
        const served = await serveAccountFrom(em, householdAccount, connection, accountId);
        const movedFrom = served.movedFrom?.enableBankingConnectionKey;
        if (movedFrom !== undefined) previousConnectionKeys.add(movedFrom);
        if (served.outcome === 'moved') accounts.push(householdAccount);
        continue;
      }
      if (householdAccount) {
        await holdSessionAccount(em, connection, { ...sessionAccount, uid: accountId }, householdAccount);
        offersHeld += 1;
        logger.info({ accountKey: householdAccount.accountKey, enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Enable Banking link holds back an account another member already linked; offering it instead');
        continue;
      }
    }
    if (!existingActive && lookAlike !== undefined && reconnects !== undefined && answer === undefined) {
      unmatchedCards.push({ accountId, reconnect, sessionAccount });
      continue;
    }
    if (!existingActive && lookAlike !== undefined) await warnOfPossibleDuplicate(em, reconnect, accountId);
    await linkAccount({ accountId, existing: existingActive, existingDeleted, reconnect, sessionAccount });
  }

  // The renewed connection's own unanswered questions: their look-alikes stay candidates for this
  // link's cards, and the questions are asked again here, so ignoring one never adds the card twice.
  const carried = reconnects !== undefined && answer === undefined && !options.separateCopy
    ? await carriedQuestions(em, owner, reconnects)
    : { lookAlikeAccountKeys: [], questionKeys: [] };
  for (const { accountId, reconnect, sessionAccount } of unmatchedCards) {
    const candidates = await similarAccounts(em, reconnect, carried.lookAlikeAccountKeys);
    if (candidates.length > 0) {
      await holdUnmatchedCard(em, connection, owner, { ...sessionAccount, uid: accountId }, candidates);
      questionsHeld += 1;
      logger.info({ enableBankingConnectionKey: connection.enableBankingConnectionKey, lookAlikeAccountKeys: candidates.map((account) => account.accountKey) }, 'Enable Banking reconnect holds back a card it could not match; asking whether it is one of its look-alikes');
      continue;
    }
    await warnOfPossibleDuplicate(em, reconnect, accountId);
    await linkAccount({ accountId, existing: null, existingDeleted: null, reconnect, sessionAccount });
  }

  if (carried.questionKeys.length > 0 && reconnects !== undefined) {
    await em.nativeDelete(ReconnectCardQuestion, { reconnectCardQuestionKey: { $in: carried.questionKeys } }, { filters: false });
    // Its questions moved here; a connection left with no account is retired like any other.
    previousConnectionKeys.add(reconnects);
  }
  // A card an account of the person's is now known by needs no question anywhere.
  await forgetQuestionsAbout(em, owner, accounts.flatMap((account) => (account.identificationHash ? [account.identificationHash] : [])));

  const connectionsRetired = await retireEmptiedConnections(em, connection, previousConnectionKeys);

  return { accounts, accountsAdded, accountsCreated: accounts.length, accountsSkipped: skippedReasons.length, connectionsRetired, offersHeld, questionsHeld, skippedReasons };
}

/**
 * Locks, in key order, every account a link of this person's can touch: their own, which it may move, and all
 * their connections serve, which retiring one of those locks. A caller that runs the link in its own
 * transaction takes them right after the household, or it would hold the account it moves while it asks for
 * one with a lower key. Don't lock one again `for update` (see `transaction-lock.ts`).
 */
export async function lockAccountsOfLinksBy(tx: EntityManager, owner: { appuserKey: number; tenantKey: number }): Promise<void> {
  const own = { disableIdentityMap: true, filters: false } as const;
  const accounts = await tx.find(Account, { accountOwnerAppuserKey: { appuserKey: owner.appuserKey }, tenantKey: { tenantKey: owner.tenantKey } }, { ...own, fields: ['accountKey'] });
  const connections = await tx.find(EnableBankingConnection, { appuserKey: { appuserKey: owner.appuserKey }, tenantKey: { tenantKey: owner.tenantKey } }, { ...own, fields: ['enableBankingConnectionKey'] });
  const served = await accountsOnConnections(tx, owner.tenantKey, { enableBankingConnectionKeys: connections.map((connection) => connection.enableBankingConnectionKey) });
  await lockAccounts(tx, owner.tenantKey, [...new Set([...accounts.map((account) => account.accountKey), ...served])]);
}

/** What a reconnect match compares a session account with. */
interface ReconnectInput {
  card: boolean;
  claimedAccountKeys: Set<number>;
  connection: EnableBankingConnection;
  currency: Currency;
  iban: string | undefined;
  identificationHash: string | undefined;
  institution: AccountFinancialInstitution;
  name: string | undefined;
  /** The connection this link renews, the only one whose accounts are taken by name; undefined for a new connection. */
  reconnects: number | undefined;
  tenantKey: NonNullable<EnableBankingConnection['tenantKey']>;
  /**
   * No other session account of this link has the same `lookAlikeKey`, and the person did not answer
   * that it is a different card from those on the connection: only then is it matched by name.
   */
  uniqueInSession: boolean;
}

/**
 * The existing account a reconnected session account stands for, or null. Only an active account of
 * the same owner, household, bank and currency (one IBAN can carry several currency pockets, each its
 * own account) that no other session account of this link has claimed, matched on, in order:
 *
 * 1. Enable Banking's `identification_hash`, which it documents as matching accounts between sessions;
 * 2. the IBAN;
 * 3. for an account the bank sends without an IBAN (cards, and the odd account that has none), its
 *    name and whether it is a card, when exactly one open account without an account number has them
 *    on the connection the person chose to Reconnect, and no other session account of this link looks
 *    the same. An account whose stored identification hash differs is another account, whatever its
 *    name. An account on any other connection is never taken by name: a person with two logins at one
 *    bank can hold a card of the same name on each. A new connection takes no account by name.
 *
 * An account the user removed is not brought back by a reconnect.
 */
async function findReconnectedAccount(em: EntityManagerLike, input: ReconnectInput): Promise<Account | null> {
  const unclaimed = (candidates: Account[]) => candidates.find((candidate) => !input.claimedAccountKeys.has(candidate.accountKey)) ?? null;
  if (input.identificationHash) {
    const byHash = unclaimed(await em.find(Account, { ...sameBankAccounts(input), identificationHash: input.identificationHash }, { orderBy: { accountKey: 'asc' } }));
    if (byHash) return byHash;
  }
  const iban = input.iban?.trim();
  if (iban) return unclaimed(await em.find(Account, { ...sameBankAccounts(input), accountNumber: iban }, { orderBy: { accountKey: 'asc' } }));
  if (input.reconnects === undefined || !input.uniqueInSession || !input.name) return null;
  const name = comparableName(input.name);
  const byName = (await lookAlikeAccounts(em, input)).filter((candidate) => comparableName(candidate.accountName) === name && !(candidate.identificationHash && input.identificationHash));
  return byName.length === 1 ? byName[0] ?? null : null;
}

/** The owner's active accounts at this bank in this currency, in this household. */
function sameBankAccounts(input: ReconnectInput) {
  return {
    accountFinancialInstitutionKey: input.institution,
    accountOwnerAppuserKey: input.connection.appuserKey,
    currencyKey: input.currency,
    deletedAt: undefined,
    tenantKey: input.tenantKey,
  };
}

/** Statuses of a connection that completed its consent and moved accounts. */
const COMPLETED_CONNECTION_STATUSES = [EnableBankingConnectionStatus.LINKED, EnableBankingConnectionStatus.EXPIRED];
/** Safety bound when walking a renewal chain. */
const MAX_RENEWAL_CHAIN_HOPS = 10;

/**
 * The connection this link renews: the one the person chose to Reconnect, checked when the link
 * started. Undefined for a new connection.
 *
 * When two Reconnect links were started for the same connection and the first already completed,
 * the chosen connection was retired and its accounts moved to the connection that renewed it
 * (`reconnectsEnableBankingConnectionKey`). Follow that pointer to the single live connection
 * holding those accounts so the second link reuses its IBAN-less cards and retires the first
 * instead of duplicating them. Never reaches beyond the chosen connection and its renewal chain:
 * if the chosen connection was removed without being renewed, or no single live renewing
 * connection exists, returns undefined and logs why.
 */
async function renewedConnectionKey(em: EntityManagerLike, connection: EnableBankingConnection): Promise<number | undefined> {
  const key = (connection.reconnectsEnableBankingConnectionKey as null | undefined | { enableBankingConnectionKey?: number })?.enableBankingConnectionKey;
  if (key === undefined) return undefined;
  const renewed = await em.findOne(EnableBankingConnection, { enableBankingConnectionKey: key }, { filters: false, refresh: true });
  if (renewed && !renewed.deletedAt) return key;

  const followed = await followRenewalChain(em, connection, key);
  if (followed !== undefined) return followed;

  logger.warn(
    { enableBankingConnectionKey: connection.enableBankingConnectionKey, reconnectsEnableBankingConnectionKey: key },
    'Enable Banking reconnect: the connection it renews was removed or retired since the link started; matching no account by name',
  );
  return undefined;
}

/**
 * Follows `reconnectsEnableBankingConnectionKey` forward from a retired connection `startKey`
 * (scoped to the same owner, household and bank) to find the single live completed connection that
 * now holds its accounts. Uses a visited set and hop cap so cycles can never loop, and returns
 * undefined unless exactly one live renewing connection exists.
 */
async function followRenewalChain(em: EntityManagerLike, connection: EnableBankingConnection, startKey: number): Promise<number | undefined> {
  const visited = new Set<number>([connection.enableBankingConnectionKey, startKey]);
  let frontier = [startKey];
  const liveKeys = new Set<number>();

  for (let hop = 0; hop < MAX_RENEWAL_CHAIN_HOPS && frontier.length > 0; hop += 1) {
    const nextConnections = await em.find(
      EnableBankingConnection,
      {
        appuserKey: connection.appuserKey,
        aspspCountry: connection.aspspCountry,
        aspspName: connection.aspspName,
        reconnectsEnableBankingConnectionKey: { $in: frontier },
        status: { $in: COMPLETED_CONNECTION_STATUSES },
        tenantKey: connection.tenantKey,
      },
      { filters: false, refresh: true },
    );
    const nextFrontier: number[] = [];
    for (const candidate of nextConnections) {
      const candidateKey = candidate.enableBankingConnectionKey;
      if (visited.has(candidateKey)) continue;
      visited.add(candidateKey);
      if (candidate.deletedAt) nextFrontier.push(candidateKey);
      else liveKeys.add(candidateKey);
    }
    frontier = nextFrontier;
  }

  return liveKeys.size === 1 ? [...liveKeys][0] : undefined;
}

/**
 * The accounts a session account without an IBAN could stand for: the owner's open accounts at this
 * bank, in this currency, of the same kind (card or not), with no account number, and not claimed by
 * another session account of this link, on the connection the person chose to Reconnect. For a new
 * connection, those on any other connection: never matched, only reported as possible duplicates.
 */
function connectionKeyOf(account: Account): number | undefined {
  return (account.enableBankingConnectionKey as undefined | { enableBankingConnectionKey?: number })?.enableBankingConnectionKey;
}

async function lookAlikeAccounts(em: EntityManagerLike, input: ReconnectInput, where: Record<string, unknown> = { enableBankingConnectionKey: input.reconnects ?? { $ne: null } }): Promise<Account[]> {
  const candidates = await em.find(Account, { ...sameBankAccounts(input), ...where }, { orderBy: { accountKey: 'asc' }, populate: ['accountTypeKey'] });
  return candidates.filter((candidate) => !input.claimedAccountKeys.has(candidate.accountKey)
    && !candidate.closed
    && !candidate.accountNumber?.trim()
    && isCardAccount(candidate) === input.card
    && connectionKeyOf(candidate) !== input.connection.enableBankingConnectionKey);
}

/**
 * The look-alikes a Reconnect asks the person about for a card it matched to nothing: those of
 * {@link lookAlikeAccounts} on the renewed connection, and those the renewed connection's unanswered
 * questions still offer (`carriedAccountKeys`), whatever their names (a card the person renamed shares
 * nothing with the bank's name), except one that stores another identification hash (another card for
 * certain).
 */
async function similarAccounts(em: EntityManagerLike, input: ReconnectInput, carriedAccountKeys: readonly number[]): Promise<Account[]> {
  if (input.reconnects === undefined) return [];
  const own = await lookAlikeAccounts(em, input);
  const carried = carriedAccountKeys.length > 0 ? await lookAlikeAccounts(em, input, { accountKey: { $in: [...carriedAccountKeys] } }) : [];
  const byKey = new Map([...own, ...carried].map((candidate) => [candidate.accountKey, candidate]));
  return [...byKey.values()]
    .sort((first, second) => first.accountKey - second.accountKey)
    .filter((candidate) => !(candidate.identificationHash && input.identificationHash && candidate.identificationHash !== input.identificationHash));
}

/**
 * Logs a new account without an IBAN created beside accounts it may duplicate: no account matched it
 * confidently, so both are kept for the user to resolve. Keys only: names and numbers stay out of the log.
 */
async function warnOfPossibleDuplicate(em: EntityManagerLike, input: ReconnectInput, accountId: string): Promise<void> {
  const lookAlikes = await lookAlikeAccounts(em, input);
  if (lookAlikes.length === 0) return;
  logger.warn(
    { accountId, enableBankingConnectionKey: input.connection.enableBankingConnectionKey, possibleDuplicateAccountKeys: lookAlikes.map((candidate) => candidate.accountKey) },
    'Enable Banking link created an account without an IBAN beside a possible duplicate it could not match confidently; kept both',
  );
}

/**
 * What tells apart the session accounts without an IBAN that a reconnect matches by name: currency,
 * card or not, and name. Undefined for an account with an IBAN, which is matched on that.
 */
function lookAlikeKey(sessionAccount: EnableBankingSessionAccount, aspspName: string | undefined): string | undefined {
  if (sessionAccount.account_id?.iban?.trim()) return undefined;
  return JSON.stringify([sessionAccount.currency ?? null, sessionAccount.cash_account_type === 'CARD', comparableName(bankAccountName(sessionAccount.name, aspspName))]);
}

/** A name as a reconnect compares it: trimmed, spaces collapsed, case ignored. */
function comparableName(name: null | string | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The keys of the household's accounts a session account of this link names by its `uid`. */
async function accountKeysKeptByUid(em: EntityManagerLike, sessionAccounts: EnableBankingSessionAccount[], household: { accountOwnerAppuserKey: EnableBankingConnection['appuserKey']; tenantKey: NonNullable<EnableBankingConnection['tenantKey']> }): Promise<Set<number>> {
  const uids = sessionAccounts.flatMap((sessionAccount) => (sessionAccount.uid ? [sessionAccount.uid] : []));
  if (uids.length === 0) return new Set();
  const kept = await em.find(Account, { accountId: { $in: uids }, ...household });
  return new Set(kept.map((account) => account.accountKey));
}

function isUniqueConstraintError(error: unknown) {
  if (error instanceof UniqueConstraintViolationException) return true;
  if (error instanceof Error && /unique|duplicate/i.test(error.message)) return true;
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && DUPLICATE_ERROR_CODES.has(code)) return true;
  }
  return false;
}

function primaryKeyOf(tenant: NonNullable<EnableBankingConnection['tenantKey']>): number {
  return typeof tenant === 'number' ? tenant : tenant.tenantKey;
}

function primaryKeyOfAppuser(appuser: EnableBankingConnection['appuserKey']): number {
  return typeof appuser === 'number' ? appuser : appuser.appuserKey;
}

/**
 * Soft-deletes the earlier connections (same owner and household) left with no active account, and moves
 * the accounts they stood by for, in one transaction: an account that then has no connection waits for no
 * bank (`endBankWaits`). It locks in the order every removal does (the household, the accounts, the
 * connections) and counts a connection's accounts once it holds it: an answer that moves an account onto it
 * (`reconnect-card-question.service.ts`) holds the same lock, so a connection is never retired while an
 * account is arriving on it, and an answer never lands on a retired one.
 */
async function retireEmptiedConnections(em: EntityManagerLike, connection: EnableBankingConnection, connectionKeys: ReadonlySet<number>): Promise<number> {
  if (connectionKeys.size === 0 || !connection.tenantKey) return 0;
  const tenantKey = primaryKeyOf(connection.tenantKey);
  const enableBankingConnectionKeys = [...connectionKeys].sort((a, b) => a - b);
  const retired = await em.transactional(async (tx) => {
    await lockTenant(tx, tenantKey);
    const served = await accountsOnConnections(tx, tenantKey, { enableBankingConnectionKeys });
    await lockAccounts(tx, tenantKey, served);
    const now = new Date();
    const retiredKeys: number[] = [];
    for (const enableBankingConnectionKey of enableBankingConnectionKeys) {
      const previous = await tx.findOne(
        EnableBankingConnection,
        { appuserKey: connection.appuserKey, deletedAt: undefined, enableBankingConnectionKey, tenantKey: connection.tenantKey },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (!previous || await tx.count(Account, { deletedAt: undefined, enableBankingConnectionKey }) > 0) continue;
      previous.deletedAt = now;
      // Read on its own: a populated read cannot take the lock (FOR UPDATE on an outer join).
      const bankConnectionKey = (previous.bankConnectionKey as undefined | { bankConnectionKey?: number })?.bankConnectionKey;
      const bankConnection = bankConnectionKey === undefined ? null : await tx.findOne(BankConnection, { bankConnectionKey, deletedAt: undefined });
      if (bankConnection) bankConnection.deletedAt = now;
      retiredKeys.push(enableBankingConnectionKey);
    }
    if (retiredKeys.length === 0) return 0;
    await tx.flush();
    await forgetConnectionLinks(tx, retiredKeys);
    await endBankWaits(tx, tenantKey, served);
    return retiredKeys.length;
  });
  if (retired > 0) logger.info({ connectionsRetired: retired, enableBankingConnectionKey: connection.enableBankingConnectionKey }, 'Enable Banking reconnect moved every account off earlier connections; retired them');
  return retired;
}
