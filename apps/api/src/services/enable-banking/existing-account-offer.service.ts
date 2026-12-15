import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { Account } from '@entity/Account';
import { AccountShare, AccountShareAccess } from '@entity/AccountShare';
import { Appuser } from '@entity/Appuser';
import { BankConnection } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { Tenant } from '@entity/Tenant';
import type { AccountActor } from '@service/account/account-access';
import { accountNameOrNull, bankAccountName } from '@utils/account-name';
import { getRef } from '@utils/em-helpers';
import { ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';

import { createInitialEnableBankingAccounts } from './enable-banking-initial-accounts.service';
import { comparableIban, mayBeOffered } from './existing-household-account';

/**
 * Two members of a household who hold one bank account together can each link it from their own
 * bank login. The second link would store the account, and every transaction, again, and the
 * household's totals would count it twice. So a link that finds the session account's IBAN, bank and
 * currency already on another member's account adds nothing for it, and offers that account instead
 * (`ExistingAccountOffer`). The member chooses:
 *
 * - **Use the existing account.** No account is added. When the account is private and they cannot
 *   see it yet, they get a `read` share: their own consent at the bank just showed the bank lets them
 *   see this IBAN, so its balance and transactions are no secret from them, and reading changes
 *   nothing of the owner's. The account owner or the household owner can raise or remove the share
 *   as for any other. The account keeps syncing through the connection it was linked with; the
 *   member's connection does not sync it too (an account syncs from one connection, and one sync
 *   per account keeps every row stored once). A connection left with no account and nothing to
 *   decide is removed, and its consent at the bank ended, as when a bank shares no account.
 * - **Add a separate copy.** The account is added as the link would have added it, on purpose.
 *
 * Until they choose, the offer names the existing account and its owner and nothing else of it: no
 * balance, no transactions. Only the member who made the link sees and decides it.
 */

export type ExistingAccountChoice = 'add_separate' | 'use_existing';

export interface ExistingAccountDecision {
  accountKey: number;
  choice: ExistingAccountChoice;
}

export interface ExistingAccountOfferDto {
  connectionId: number;
  currency: null | string;
  /** The household's account, by its name only. */
  existingAccount: { accountName: null | string };
  /** The last four characters of the IBAN the member's bank shared, for telling accounts apart. */
  ibanEnding: null | string;
  institutionName: string;
  /** Who owns the existing account. */
  linkedBy: { firstName: null | string; lastName: null | string };
  offerId: number;
  /** The account's name as the member's bank sent it. */
  sessionAccountName: null | string;
}

/** The member's undecided offers in this household, on connections they still have. */
export interface DecideExistingAccountOfferResult extends ExistingAccountDecision {
  /** Accounts the choice added (0 or 1), for the analytics the link records. */
  accountsAdded: number;
  /** The connection's `BankConnection`, when an account was added and its first sync is due. */
  bankConnectionKey?: number;
  /**
   * The share the choice created (or brought back) on a private account the member could not see:
   * its owner is told (`account-share.notice`), once it committed. Absent when access already existed.
   */
  grantedShareKey?: number;
  /** The member's connection, removed because it holds no account and nothing to decide. */
  retiredConnection?: EnableBankingConnection;
}

export async function listExistingAccountOffers(em: EntityManager, actor: AccountActor): Promise<ExistingAccountOfferDto[]> {
  const offers = await em.find(
    ExistingAccountOffer,
    { appuserKey: getRef(em, Appuser, actor.appuserKey), enableBankingConnectionKey: { deletedAt: null }, tenantKey: getRef(em, Tenant, actor.tenantKey) },
    { filters: false, orderBy: { existingAccountOfferKey: 'asc' }, populate: ['accountKey', 'accountKey.accountOwnerAppuserKey', 'enableBankingConnectionKey'] },
  );
  return offers.map((offer) => {
    const connection = offer.enableBankingConnectionKey;
    const owner = offer.accountKey.accountOwnerAppuserKey;
    const iban = comparableIban(offer.sessionAccount.account_id?.iban);
    return {
      connectionId: connection.enableBankingConnectionKey,
      currency: offer.sessionAccount.currency ?? null,
      existingAccount: { accountName: accountNameOrNull(offer.accountKey.accountName) },
      ibanEnding: iban ? iban.slice(-4) : null,
      institutionName: connection.aspspName,
      linkedBy: { firstName: owner?.firstName ?? null, lastName: owner?.lastName ?? null },
      offerId: offer.existingAccountOfferKey,
      sessionAccountName: bankAccountName(offer.sessionAccount.name, connection.aspspName) ?? null,
    };
  });
}

/**
 * Carries out the member's choice for one of their offers, once: a second decision of the same offer
 * finds it gone (404). `em` must be a system context (no tenant filter): every read here names the
 * household and the member itself, as the consent callback does.
 */
export async function decideExistingAccountOffer(em: EntityManager, offerId: number, actor: AccountActor, choice: ExistingAccountChoice): Promise<DecideExistingAccountOfferResult> {
  return em.transactional(async (tx) => {
    const offer = await tx.findOne(
      ExistingAccountOffer,
      { appuserKey: getRef(tx, Appuser, actor.appuserKey), existingAccountOfferKey: offerId, tenantKey: getRef(tx, Tenant, actor.tenantKey) },
      { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!offer) throw new NotFoundError(`Offer ${offerId} not found`);
    const connection = await tx.findOne(
      EnableBankingConnection,
      { deletedAt: null, enableBankingConnectionKey: offer.enableBankingConnectionKey.enableBankingConnectionKey },
      { filters: false, populate: ['bankConnectionKey', 'enableBankingCredentialKey'] },
    );
    if (!connection) throw new NotFoundError(`Offer ${offerId} not found`);

    if (choice === 'add_separate') {
      if (connection.status !== EnableBankingConnectionStatus.LINKED) throw new ConflictError('The bank connection is no longer linked');
      const result = await createInitialEnableBankingAccounts(tx, connection, [offer.sessionAccount], { separateCopy: true });
      const added = result.accounts[0];
      if (!added) throw new ConflictError('The account could not be added');
      tx.remove(offer);
      await tx.flush();
      const bankConnectionKey = connection.bankConnectionKey?.bankConnectionKey;
      return { accountKey: added.accountKey, accountsAdded: result.accountsAdded, choice, ...(bankConnectionKey ? { bankConnectionKey } : {}) };
    }

    const account = await tx.findOne(Account, { accountKey: offer.accountKey.accountKey, closed: false, deletedAt: null, tenantKey: getRef(tx, Tenant, actor.tenantKey) }, { filters: false });
    if (!account || !(await mayBeOffered(tx, account, actor))) {
      throw new ConflictError('The account is no longer in the household', ERROR_CODE.EXISTING_ACCOUNT_UNAVAILABLE);
    }
    const granted = await grantRead(tx, account, actor);
    tx.remove(offer);
    await tx.flush();
    const retiredConnection = await retireIfEmpty(tx, connection);
    return {
      accountKey: account.accountKey,
      accountsAdded: 0,
      choice,
      ...(granted ? { grantedShareKey: granted.accountShareKey } : {}),
      ...(retiredConnection ? { retiredConnection } : {}),
    };
  });
}

/**
 * A `read` share for the actor on a private account they cannot see yet, returned so its owner can
 * be told; a share they hold already is kept as it is, and nothing is returned.
 */
async function grantRead(em: EntityManager, account: Account, actor: AccountActor): Promise<AccountShare | undefined> {
  if (!account.isPrivate || account.accountOwnerAppuserKey?.appuserKey === actor.appuserKey) return undefined;
  const share = await em.findOne(AccountShare, { accountKey: account, appuserKey: getRef(em, Appuser, actor.appuserKey) }, { filters: false });
  if (share && !share.deletedAt) return undefined;
  if (share) {
    // A soft-deleted row grants nothing; it comes back as read, as a new one would be.
    share.deletedAt = undefined;
    share.access = AccountShareAccess.READ;
    return share;
  }
  return em.create(AccountShare, {
    access: AccountShareAccess.READ,
    accountKey: account,
    appuserKey: getRef(em, Appuser, actor.appuserKey),
    tenantKey: getRef(em, Tenant, actor.tenantKey),
  }, { partial: true });
}

/** Soft-deletes the connection (and its `BankConnection`) when it holds no account and no offer is left on it. */
async function retireIfEmpty(em: EntityManager, connection: EnableBankingConnection): Promise<EnableBankingConnection | undefined> {
  const [accounts, offers] = await Promise.all([
    em.count(Account, { deletedAt: null, enableBankingConnectionKey: connection }, { filters: false }),
    em.count(ExistingAccountOffer, { enableBankingConnectionKey: connection }, { filters: false }),
  ]);
  if (accounts > 0 || offers > 0) return undefined;
  const now = new Date();
  connection.deletedAt = now;
  const bankConnection = connection.bankConnectionKey;
  if (bankConnection && !bankConnection.deletedAt) bankConnection.deletedAt = now;
  await em.flush();
  return connection;
}

/** The `BankConnection` row behind a connection key, for the first-sync enqueue. A system read. */
export function bankConnectionFor(em: EntityManager, bankConnectionKey: number): Promise<BankConnection> {
  return em.findOneOrFail(BankConnection, { bankConnectionKey }, { filters: false, populate: ['appuserKey', 'tenantKey'] });
}
