import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { Tenant } from '@entity/Tenant';
import type { AccountActor } from '@service/account/account-access';
import { lockTenantAsMember } from '@service/household/household-membership.service';
import { accountNameOrNull, bankAccountName } from '@utils/account-name';
import { getRef } from '@utils/em-helpers';
import { ConflictError, ERROR_CODE, NotFoundError } from '@utils/errors';

import { createInitialEnableBankingAccounts, type CreateInitialEnableBankingAccountsOptions, lockAccountsOfLinksBy } from './enable-banking-initial-accounts.service';
import { standingLookAlikes } from './reconnect-card-lookalike';

/**
 * A Reconnect that could not match a card (an account the bank sends without an IBAN) to an account of
 * the connection it renews, while that connection holds look-alikes, asks the person instead of adding
 * it: "Is this the same card as …?" (`ReconnectCardQuestion`). They answer:
 *
 * - **The same card as one of them.** That account is re-keyed onto the new connection, as a Reconnect
 *   does when it matches: the same row keeps its history, the sync still finds the rows stored under
 *   its old `uid`, nothing is stored twice, and the old connection is retired once it holds nothing.
 * - **A different card.** It is added as a new account, as the link would have added it.
 * - **Dismiss.** Nothing is added; for a question none of whose look-alikes is left.
 *
 * Both of the first two store the bank's identification hash on the account when the bank sends one,
 * so the next Reconnect recognises the card. Neither is taken on a connection that has ended: the next
 * Reconnect of it asks again (`carriedQuestions`). Only the person who made the link sees and answers
 * the question; the look-alikes are their own accounts.
 */

export interface AnswerReconnectCardQuestionResult {
  /** The account the card now is: the one chosen, or the one added; null when dismissed. */
  accountKey: null | number;
  /** Accounts the answer added (0 or 1), for the analytics the link records. */
  accountsAdded: number;
  /** The connection's `BankConnection`, when the account's first sync is due. */
  bankConnectionKey?: number;
  choice: ReconnectCardAnswer['choice'];
}

export type ReconnectCardAnswer = { accountKey: number; choice: 'same_card' } | { choice: 'different' } | { choice: 'dismiss' };

export interface ReconnectCardQuestionDto {
  connectionId: number;
  currency: null | string;
  institutionName: string;
  /** The person's accounts the card may be, still open and still where the link found them. */
  lookAlikes: { accountKey: number; accountName: null | string }[];
  questionId: number;
  /** The card's name as the bank sent it. */
  sessionAccountName: null | string;
}

/**
 * The person's unanswered questions in this household, on connections they still have. A question
 * about a card one of their accounts already stores the identification hash of is not shown: the card
 * is known, and the next link forgets the question.
 */
export async function listReconnectCardQuestions(em: EntityManager, actor: AccountActor): Promise<ReconnectCardQuestionDto[]> {
  const questions = await em.find(
    ReconnectCardQuestion,
    { appuserKey: getRef(em, Appuser, actor.appuserKey), enableBankingConnectionKey: { deletedAt: null }, tenantKey: getRef(em, Tenant, actor.tenantKey) },
    { filters: false, orderBy: { reconnectCardQuestionKey: 'asc' }, populate: ['enableBankingConnectionKey'] },
  );
  const known = await knownHashes(em, actor, questions);
  const listed: ReconnectCardQuestionDto[] = [];
  for (const question of questions) {
    const hash = hashOf(question);
    if (hash && known.has(hash)) continue;
    const connection = question.enableBankingConnectionKey;
    const lookAlikes = await standingLookAlikes(em, lookAlikeQuery(question, actor));
    listed.push({
      connectionId: connection.enableBankingConnectionKey,
      currency: question.sessionAccount.currency ?? null,
      institutionName: connection.aspspName,
      lookAlikes: lookAlikes.map((account) => ({ accountKey: account.accountKey, accountName: accountNameOrNull(account.accountName) })),
      questionId: question.reconnectCardQuestionKey,
      sessionAccountName: bankAccountName(question.sessionAccount.name, connection.aspspName) ?? null,
    });
  }
  return listed;
}

/**
 * Carries out the person's answer to one of their questions, once: a second answer finds it gone
 * (404), as does anyone else's. `em` must be a system context (no tenant filter): every read here
 * names the household and the person itself, as the consent callback does.
 *
 * The household is locked first, then the accounts, then the question and its connection, as in every removal.
 * Retiring a connection takes that last lock before it counts the accounts left on it, so an account never
 * lands on a connection retired meanwhile.
 */
export async function answerReconnectCardQuestion(em: EntityManager, questionId: number, actor: AccountActor, answer: ReconnectCardAnswer): Promise<AnswerReconnectCardQuestionResult> {
  return em.transactional(async (tx) => {
    // Before the connection: a member leaving holds the household and their accounts, then ends it.
    if (!(await lockTenantAsMember(tx, actor.tenantKey, actor.appuserKey))) throw new NotFoundError(`Question ${questionId} not found`);
    await lockAccountsOfLinksBy(tx, actor);
    const question = await tx.findOne(
      ReconnectCardQuestion,
      { appuserKey: getRef(tx, Appuser, actor.appuserKey), reconnectCardQuestionKey: questionId, tenantKey: getRef(tx, Tenant, actor.tenantKey) },
      { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!question) throw new NotFoundError(`Question ${questionId} not found`);
    const connection = await tx.findOne(
      EnableBankingConnection,
      { enableBankingConnectionKey: question.enableBankingConnectionKey.enableBankingConnectionKey },
      { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true },
    );
    if (!connection || connection.deletedAt) throw new NotFoundError(`Question ${questionId} not found`);

    if (answer.choice === 'dismiss') {
      tx.remove(question);
      await tx.flush();
      return { accountKey: null, accountsAdded: 0, choice: answer.choice };
    }
    if (connection.status !== EnableBankingConnectionStatus.LINKED) {
      throw new ConflictError('This bank connection has ended. Reconnect the bank to answer for this card.', ERROR_CODE.RECONNECT_CARD_CONNECTION_ENDED);
    }
    await tx.populate(connection, ['bankConnectionKey', 'enableBankingCredentialKey']);

    let reconnectCardAnswer: CreateInitialEnableBankingAccountsOptions['reconnectCardAnswer'] = 'different';
    if (answer.choice === 'same_card') {
      // Read under the lock on it, so two answers naming one account cannot both take it: the second finds it moved.
      const [account] = (await standingLookAlikes(tx, lookAlikeQuery(question, actor), { refresh: true }))
        .filter((candidate) => candidate.accountKey === answer.accountKey);
      if (!account) throw new ConflictError('That account is no longer one this card can be', ERROR_CODE.RECONNECT_CARD_UNAVAILABLE);
      reconnectCardAnswer = { account };
    }

    // Gone before the link runs, which forgets every question about the card it now knows.
    const sessionAccount = question.sessionAccount;
    tx.remove(question);
    await tx.flush();
    const result = await createInitialEnableBankingAccounts(tx, connection, [sessionAccount], { reconnectCardAnswer });
    const linked = result.accounts[0];
    if (!linked) {
      throw new ConflictError('The card could not be added to this household: the bank sent it in a currency WonderMoney does not know, or it belongs to another household.', ERROR_CODE.RECONNECT_CARD_NOT_ADDED);
    }
    const bankConnectionKey = connection.bankConnectionKey?.bankConnectionKey;
    return { accountKey: linked.accountKey, accountsAdded: result.accountsAdded, choice: answer.choice, ...(bankConnectionKey ? { bankConnectionKey } : {}) };
  });
}

/** The identification hashes, among these questions' cards, that one of the person's accounts stores. */
function hashOf(question: ReconnectCardQuestion): string | undefined {
  return question.sessionAccount.identification_hash?.trim() || undefined;
}

async function knownHashes(em: EntityManager, actor: AccountActor, questions: ReconnectCardQuestion[]): Promise<Set<string>> {
  const hashes = [...new Set(questions.flatMap((question) => hashOf(question) ?? []))];
  if (hashes.length === 0) return new Set();
  const accounts = await em.find(
    Account,
    { accountOwnerAppuserKey: getRef(em, Appuser, actor.appuserKey), deletedAt: null, identificationHash: { $in: hashes }, tenantKey: getRef(em, Tenant, actor.tenantKey) },
    { fields: ['identificationHash'], filters: false },
  );
  return new Set(accounts.flatMap((account) => account.identificationHash ?? []));
}

function lookAlikeQuery(question: ReconnectCardQuestion, actor: AccountActor) {
  return {
    appuserKey: actor.appuserKey,
    identificationHash: hashOf(question),
    lookAlikes: question.lookAlikes,
    tenantKey: actor.tenantKey,
  };
}
