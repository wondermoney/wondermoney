import { Account } from '@entity/Account';
import type { EnableBankingConnection } from '@entity/EnableBankingConnection';
import type { HeldSessionAccount } from '@entity/ExistingAccountOffer';
import { type ReconnectCardLookAlike, ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';

/**
 * The parts of a Reconnect's question about a card it could not match ("Is this the same card as …?")
 * that the consent callback and the answer need: holding the card back as a question, which of its
 * look-alikes still stand, carrying an unanswered question over to the next Reconnect, and forgetting
 * a question once the card is known. Answering is `reconnect-card-question.service.ts`.
 */

interface EntityManagerLike {
  create<T>(entityClass: new (...args: never[]) => T, data: Partial<T>, options?: Record<string, unknown>): T;
  find<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<T[]>;
  findOne<T>(entityClass: new (...args: never[]) => T, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<null | T>;
  flush(): Promise<void>;
  nativeDelete(entityClass: new (...args: never[]) => unknown, where: Record<string, unknown>, options?: Record<string, unknown>): Promise<number>;
}

/** What a question's look-alike must still be when it is listed or chosen. */
export interface StandingLookAlikeQuery {
  appuserKey: number;
  /** The session account's identification hash: an account that stores another one is another card. */
  identificationHash: string | undefined;
  lookAlikes: readonly ReconnectCardLookAlike[];
  tenantKey: number;
}

/**
 * The look-alikes of a question that are still what the link found: the person's own, open, still on
 * the connection they were on when it asked (one a Reconnect or an earlier answer moved is taken),
 * and not storing another identification hash. Explicit predicates on the household and the person,
 * whatever the context's filters.
 */
export async function standingLookAlikes(em: EntityManagerLike, query: StandingLookAlikeQuery, options: Record<string, unknown> = {}): Promise<Account[]> {
  if (query.lookAlikes.length === 0) return [];
  const accounts = await em.find(Account, {
    ...(query.identificationHash ? { $or: [{ identificationHash: null }, { identificationHash: query.identificationHash }] } : {}),
    accountKey: { $in: query.lookAlikes.map((lookAlike) => lookAlike.accountKey) },
    accountOwnerAppuserKey: query.appuserKey,
    closed: false,
    deletedAt: null,
    tenantKey: query.tenantKey,
  }, { filters: false, orderBy: { accountKey: 'asc' }, ...options });
  const askedOn = new Map(query.lookAlikes.map((lookAlike) => [lookAlike.accountKey, lookAlike.connectionKey]));
  return accounts.filter((account) => connectionKeyOf(account) === askedOn.get(account.accountKey));
}

/** The person a question is for, in which household. */
interface QuestionOwner {
  appuserKey: number;
  tenantKey: number;
}

/**
 * Holds a session account back as a question. A repeated callback finds it already there. Another
 * open question of the person's about the same card (the same identification hash) is replaced: the
 * card is asked about once, on its newest connection.
 */
export async function holdUnmatchedCard(
  em: EntityManagerLike,
  connection: EnableBankingConnection,
  owner: QuestionOwner,
  sessionAccount: HeldSessionAccount,
  lookAlikes: readonly Account[],
): Promise<void> {
  const where = { accountId: sessionAccount.uid, enableBankingConnectionKey: connection.enableBankingConnectionKey };
  if (await em.findOne(ReconnectCardQuestion, where, { filters: false })) return;
  const hash = sessionAccount.identification_hash?.trim();
  if (hash) await forgetQuestionsAbout(em, owner, [hash], connection.enableBankingConnectionKey);
  em.create(ReconnectCardQuestion, {
    accountId: sessionAccount.uid,
    appuserKey: connection.appuserKey,
    enableBankingConnectionKey: connection,
    lookAlikes: lookAlikes.flatMap((account) => {
      const connectionKey = connectionKeyOf(account);
      return connectionKey === undefined ? [] : [{ accountKey: account.accountKey, connectionKey }];
    }),
    sessionAccount: heldCopyOf(sessionAccount),
    tenantKey: connection.tenantKey,
  }, { partial: true });
  await em.flush();
}

/**
 * Deletes the person's open questions about cards with these identification hashes (other than on
 * `exceptConnectionKey`): an account of theirs stores the hash now, so the card is known.
 */
export async function forgetQuestionsAbout(em: EntityManagerLike, owner: QuestionOwner, hashes: readonly string[], exceptConnectionKey?: number): Promise<void> {
  if (hashes.length === 0) return;
  const known = new Set(hashes);
  const questions = await em.find(ReconnectCardQuestion, { appuserKey: owner.appuserKey, tenantKey: owner.tenantKey }, { filters: false });
  const stale = questions.filter((question) => {
    const hash = question.sessionAccount.identification_hash?.trim();
    return hash !== undefined && known.has(hash) && question.enableBankingConnectionKey.enableBankingConnectionKey !== exceptConnectionKey;
  });
  if (stale.length === 0) return;
  await em.nativeDelete(ReconnectCardQuestion, { reconnectCardQuestionKey: { $in: stale.map((question) => question.reconnectCardQuestionKey) } }, { filters: false });
}

/**
 * The look-alikes, still standing, of the person's open questions on `connectionKey`, and those
 * questions' keys: a Reconnect of that connection asks about its cards again with them.
 */
export async function carriedQuestions(em: EntityManagerLike, owner: QuestionOwner, connectionKey: number): Promise<{ lookAlikeAccountKeys: number[]; questionKeys: number[] }> {
  const questions = await em.find(ReconnectCardQuestion, { appuserKey: owner.appuserKey, enableBankingConnectionKey: connectionKey, tenantKey: owner.tenantKey }, { filters: false });
  const lookAlikeAccountKeys = new Set<number>();
  for (const question of questions) {
    for (const account of await standingLookAlikes(em, { ...owner, identificationHash: undefined, lookAlikes: question.lookAlikes })) lookAlikeAccountKeys.add(account.accountKey);
  }
  return { lookAlikeAccountKeys: [...lookAlikeAccountKeys], questionKeys: questions.map((question) => question.reconnectCardQuestionKey) };
}

function connectionKeyOf(account: Account): number | undefined {
  return (account.enableBankingConnectionKey as undefined | { enableBankingConnectionKey?: number })?.enableBankingConnectionKey;
}

/** The fields of a session account a later answer needs to add it, and no others. */
export function heldCopyOf(sessionAccount: HeldSessionAccount): HeldSessionAccount {
  return {
    ...(sessionAccount.account_id?.iban ? { account_id: { iban: sessionAccount.account_id.iban } } : {}),
    ...(sessionAccount.cash_account_type ? { cash_account_type: sessionAccount.cash_account_type } : {}),
    ...(sessionAccount.currency ? { currency: sessionAccount.currency } : {}),
    ...(sessionAccount.identification_hash ? { identification_hash: sessionAccount.identification_hash } : {}),
    ...(sessionAccount.name ? { name: sessionAccount.name } : {}),
    uid: sessionAccount.uid,
  };
}
