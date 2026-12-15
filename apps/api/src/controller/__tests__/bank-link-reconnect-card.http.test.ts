import { generateKeyPairSync } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 5).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

/** Enable Banking's API: the accounts the consented session shares. Nothing reaches the network. */
const provider = vi.hoisted(() => ({ calls: [] as string[], sessionAccounts: [] as unknown[] }));
vi.mock('@service/enable-banking/enable-banking-client.service', () => ({
  createEnableBankingClient: () => {
    const record = <T>(method: string, value: T) => { provider.calls.push(method); return Promise.resolve(value); };
    return {
      deleteSession: () => record('deleteSession', undefined),
      exchangeSession: () => record('exchangeSession', { access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: provider.sessionAccounts, sessionId: `session-new-${provider.calls.length}` }),
      listInstitutions: () => record('listInstitutions', [{ country: 'PT', logo: '', maximum_consent_validity: 7_776_000, name: 'Banco Exemplo' }]),
      startAuthorization: () => record('startAuthorization', { authorizationId: 'auth-1', psuIdHash: 'hash', url: 'https://bank.example/consent' }),
    };
  },
}));

const keyFiles = vi.hoisted(() => {
  const files: Record<string, string> = {};
  return { files };
});
vi.mock('@utils/read-secret-file', () => ({
  readSecretFile: (path: string) => {
    const content = keyFiles.files[path];
    if (content === undefined) throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' });
    return content;
  },
}));

import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import request from 'supertest';

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { enableBankingCallback } from '@controller/enable-banking-callback';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountType } from '@entity/AccountType';
import type { Appuser } from '@entity/Appuser';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ReconnectCardQuestion } from '@entity/ReconnectCardQuestion';
import { errorHandler } from '@middleware/error-handler';
import bankingRoutes from '@route/banking';
import type { Enqueue } from '@service/queue/enqueue';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId, encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';

/*
 * A Reconnect is a new consent, and the bank may give every account a new id. A card the bank sends
 * without an IBAN is then recognised by Enable Banking's identification hash, which accounts linked
 * before it was stored do not have, or by a unique name on the connection being renewed, which a card
 * the person renamed does not keep. Adding such a card as a new account would store its whole history
 * again beside the old one. So when the renewed connection holds a look-alike, the link asks the
 * person whether it is the same card, and does what they answer.
 */

const KEY_FILE = '/run/secrets/enable_banking_private_key';
const INSTANCE_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
const BANK = { country: 'PT', name: 'Banco Exemplo' };
const BANK_ID = encodeEnableBankingInstitutionId(BANK);
const DAY = 24 * 60 * 60 * 1000;

/** The card as the bank sends it in a session: no IBAN, a name, and Enable Banking's hash. */
const visa = (uid: string, identificationHash = 'hash-visa') => ({ cash_account_type: 'CARD', currency: 'EUR', identification_hash: identificationHash, name: 'Visa Classic', uid });

describe('a Reconnect that finds a card it cannot match confidently', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const sent: { payload: unknown; queue: string }[] = [];
  const enqueue: Enqueue = {
    send: (queue, payload) => { sent.push({ payload, queue }); return Promise.resolve(`job-${sent.length}`); },
    sendAfter: (queue, payload) => { sent.push({ payload, queue }); return Promise.resolve(`job-${sent.length}`); },
  };
  const banking = tenantHttp('/v1/banking', bankingRoutes, { enqueue });

  const callbackApp = express();
  callbackApp.use((_req, _res, next) => {
    if (!DI.orm) throw new Error('Test database is not started');
    RequestContext.create(DI.orm.em, next);
  });
  callbackApp.get('/v1/banking/enable-banking/callback', enableBankingCallback);
  callbackApp.use(errorHandler);

  let sequence = 0;

  /** A connection of `owner` at the bank whose consent the bank has ended. */
  async function endedConnection(household: Household, owner: Appuser = household.appuser) {
    sequence += 1;
    const em = db.em().fork();
    const accessValidUntil = new Date(Date.now() - DAY);
    const bankConnection = em.create(BankConnection, {
      accessValidUntil,
      appuserKey: owner,
      externalId: `session-old-${sequence}`,
      provider: 'enable_banking',
      status: BankConnectionStatus.EXPIRED,
      tenantKey: household.tenant,
    }, { partial: true });
    const connection = em.create(EnableBankingConnection, {
      accessValidUntil,
      appuserKey: owner,
      aspspCountry: BANK.country,
      aspspName: BANK.name,
      bankConnectionKey: bankConnection,
      sessionId: `session-old-${sequence}`,
      state: `state-old-${sequence}`,
      status: EnableBankingConnectionStatus.EXPIRED,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return connection;
  }

  /**
   * A card linked through `connection` before identification hashes were stored, named `name` in
   * WonderMoney; with `iban`, a current account the bank shares with its IBAN instead.
   */
  async function cardOn(household: Household, connection: EnableBankingConnection, name: string, uid: string, { iban }: { iban?: string } = {}) {
    const em = db.em().fork();
    const institutionId = buildEnableBankingInstitutionRecordId(BANK);
    const institution = await em.findOne(AccountFinancialInstitution, { id: institutionId })
      ?? em.create(AccountFinancialInstitution, { displayName: BANK.name, id: institutionId, name: BANK.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    const creditCard = await em.findOne(AccountType, { description: 'CREDIT_CARD' }) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    const card = em.create(Account, {
      accountFinancialInstitutionKey: institution,
      accountId: uid,
      accountName: name,
      ...(iban ? { accountNumber: iban } : { accountTypeKey: creditCard }),
      accountOwnerAppuserKey: connection.appuserKey,
      balance: 0,
      closed: false,
      currencyKey: household.currency,
      enableBankingConnectionKey: getRef(em, EnableBankingConnection, connection.enableBankingConnectionKey),
      isPrivate: false,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return card;
  }

  /** `who` presses Reconnect on `connection`, and the bank's new session shares `sessionAccounts`. */
  async function reconnect(household: Household, who: Appuser, connection: EnableBankingConnection, sessionAccounts: unknown[]) {
    const started = await banking.as(who).post(`/v1/banking/bank/${BANK_ID}/start`).send({ reconnectConnectionId: connection.enableBankingConnectionKey });
    expect(started.status).toBe(200);
    const pending = await db.em().fork().findOneOrFail(EnableBankingConnection, { appuserKey: who, status: EnableBankingConnectionStatus.CREATED, tenantKey: household.tenant }, { filters: false });
    provider.sessionAccounts = sessionAccounts;
    const completed = await request(callbackApp).get('/v1/banking/enable-banking/callback').query({ code: 'consent-code', state: pending.state });
    expect(completed.headers['location']).toContain('enableBankingConnection=success');
    return pending;
  }

  const questionsOf = async (who: Appuser) => {
    const response = await banking.as(who).get('/v1/banking/reconnect-card-questions');
    expect(response.status).toBe(200);
    return response.body.questions as { connectionId: number; lookAlikes: { accountKey: number; accountName: null | string }[]; questionId: number; sessionAccountName: null | string }[];
  };
  const answer = (who: Appuser, questionId: unknown, body: Record<string, unknown>) =>
    banking.as(who).post(`/v1/banking/reconnect-card-questions/${String(questionId)}`).send(body);
  /** The household's open bank-linked accounts, oldest first. */
  const accountsIn = (household: Household) =>
    db.em().fork().find(Account, { deletedAt: null, enableBankingConnectionKey: { $ne: null }, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' }, populate: ['enableBankingConnectionKey'] });
  const reloadConnection = (connection: EnableBankingConnection) =>
    db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey }, { filters: false });

  beforeEach(() => {
    provider.calls = [];
    provider.sessionAccounts = [];
    sent.length = 0;
    keyFiles.files = { [KEY_FILE]: INSTANCE_PEM };
    vi.stubEnv('ENABLE_BANKING_APP_ID', 'instance-app');
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY_FILE', KEY_FILE);
    vi.stubEnv('ENABLE_BANKING_PRODUCTION_CONTRACT', 'true');
    vi.stubEnv('BANK_PROVIDERS', 'enable_banking');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The person renamed the card: its name shares nothing with the one the bank sends.
  it('asks whether a card the person renamed is the same card, instead of adding it again', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');

    await reconnect(household, household.appuser, ended, [visa('card-new')]);

    expect((await accountsIn(household)).map((account) => account.accountKey)).toEqual([renamed.accountKey]);
    const questions = await questionsOf(household.appuser);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({ lookAlikes: [{ accountKey: renamed.accountKey, accountName: 'Cartão da Maria' }], sessionAccountName: 'Visa Classic' });
    // The old connection still holds the card, so it is not retired yet.
    expect((await reloadConnection(ended)).deletedAt).toBeFalsy();
  });

  it('asks about two cards of the same name, rather than guessing which one is which', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const first = await cardOn(household, ended, 'Visa Classic', 'card-old-1');
    const second = await cardOn(household, ended, 'Visa Classic', 'card-old-2');

    await reconnect(household, household.appuser, ended, [visa('card-new')]);

    expect(await accountsIn(household)).toHaveLength(2);
    const [question] = await questionsOf(household.appuser);
    expect(question?.lookAlikes.map((lookAlike) => lookAlike.accountKey)).toEqual([first.accountKey, second.accountKey]);
  });

  it('keeps one account when the person answers it is the same card, moving it onto the new connection', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    const renewing = await reconnect(household, household.appuser, ended, [visa('card-new')]);
    const [question] = await questionsOf(household.appuser);

    const answered = await answer(household.appuser, question?.questionId, { accountKey: renamed.accountKey, choice: 'same_card' });

    expect(answered.status).toBe(200);
    expect(answered.body).toEqual({ accountKey: renamed.accountKey, choice: 'same_card' });
    const [kept, ...others] = await accountsIn(household);
    expect(others).toEqual([]);
    expect(kept?.accountKey).toBe(renamed.accountKey);
    expect(kept?.accountName).toBe('Cartão da Maria');
    expect(kept?.accountId).toBe('card-new');
    // The sync still finds the rows stored under the card's old id, so nothing is stored twice.
    expect(kept?.legacyStableIdAccountId).toBe('card-old');
    expect(kept?.identificationHash).toBe('hash-visa');
    expect(kept?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(renewing.enableBankingConnectionKey);
    expect((await reloadConnection(ended)).deletedAt).toBeInstanceOf(Date);
    expect(sent.map((job) => job.queue)).toEqual(['account.initial-sync']);
    expect(await questionsOf(household.appuser)).toEqual([]);
  });

  it('adds the card as a new account when the person answers it is different, and does not ask again on the next Reconnect', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const other = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    const renewing = await reconnect(household, household.appuser, ended, [visa('card-new')]);
    const [question] = await questionsOf(household.appuser);

    const answered = await answer(household.appuser, question?.questionId, { choice: 'different' });

    expect(answered.status).toBe(200);
    const accounts = await accountsIn(household);
    expect(accounts.map((account) => account.accountKey)[0]).toBe(other.accountKey);
    expect(accounts).toHaveLength(2);
    const added = accounts[1];
    expect(answered.body).toEqual({ accountKey: added?.accountKey, choice: 'different' });
    expect(added?.accountId).toBe('card-new');
    expect(added?.identificationHash).toBe('hash-visa');
    expect(added?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(renewing.enableBankingConnectionKey);
    expect(sent.map((job) => job.queue)).toEqual(['account.initial-sync']);
    expect(await questionsOf(household.appuser)).toEqual([]);

    // Months later the new consent ends too, and the person reconnects it.
    await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { accessValidUntil: new Date(Date.now() - DAY), status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    const renewedAgain = await db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { filters: false });
    await reconnect(household, household.appuser, renewedAgain, [visa('card-newer')]);

    expect(await questionsOf(household.appuser)).toEqual([]);
    const after = await accountsIn(household);
    expect(after.map((account) => [account.accountKey, account.accountId])).toEqual([[other.accountKey, 'card-old'], [added?.accountKey, 'card-newer']]);
  });

  it('asks about another card on the renewed connection whatever its name', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const gold = await cardOn(household, ended, 'Mastercard Gold', 'card-gold');

    await reconnect(household, household.appuser, ended, [visa('card-new')]);

    const [question] = await questionsOf(household.appuser);
    expect(question?.lookAlikes).toEqual([{ accountKey: gold.accountKey, accountName: 'Mastercard Gold' }]);
  });

  it('adds the card without asking when the renewed connection holds no account it could be', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    await cardOn(household, ended, 'Conta Ordenado', 'current-old', { iban: 'PT50000201231234567890154' });

    await reconnect(household, household.appuser, ended, [visa('card-new')]);

    expect(await questionsOf(household.appuser)).toEqual([]);
    expect((await accountsIn(household)).map((account) => account.accountId)).toEqual(['current-old', 'card-new']);
  });

  it('answers a question once', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, household.appuser, ended, [visa('card-new')]);
    const [question] = await questionsOf(household.appuser);

    const [first, second] = await Promise.all([
      answer(household.appuser, question?.questionId, { accountKey: renamed.accountKey, choice: 'same_card' }),
      answer(household.appuser, question?.questionId, { choice: 'different' }),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 404]);
    expect(await accountsIn(household)).toHaveLength(first.status === 200 ? 1 : 2);
  });

  it('never gives one account to two cards', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const card = await cardOn(household, ended, 'Visa Classic', 'card-old');
    // The bank sends two cards of that name, so neither is matched by its name.
    await reconnect(household, household.appuser, ended, [visa('card-a', 'hash-a'), visa('card-b', 'hash-b')]);
    const questions = await questionsOf(household.appuser);
    expect(questions.map((question) => question.lookAlikes.map((lookAlike) => lookAlike.accountKey))).toEqual([[card.accountKey], [card.accountKey]]);

    expect((await answer(household.appuser, questions[0]?.questionId, { accountKey: card.accountKey, choice: 'same_card' })).status).toBe(200);
    const refused = await answer(household.appuser, questions[1]?.questionId, { accountKey: card.accountKey, choice: 'same_card' });

    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('reconnect_card_unavailable');
    // The account taken is no longer offered; the card can still be added as a new account.
    expect((await questionsOf(household.appuser)).map((question) => question.lookAlikes)).toEqual([[]]);
    expect((await answer(household.appuser, questions[1]?.questionId, { choice: 'different' })).status).toBe(200);
    expect((await accountsIn(household)).map((account) => account.accountId)).toEqual(['card-a', 'card-b']);
  });

  it('refuses to make it the same card as an account that is not one of its look-alikes', async () => {
    const household = await seedHousehold(db.em());
    const elsewhere = await seedHousehold(db.em());
    const foreign = await cardOn(elsewhere, await endedConnection(elsewhere), 'Visa Classic', 'card-foreign');
    const ended = await endedConnection(household);
    await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, household.appuser, ended, [visa('card-new')]);
    const [question] = await questionsOf(household.appuser);

    const refused = await answer(household.appuser, question?.questionId, { accountKey: foreign.accountKey, choice: 'same_card' });

    expect(refused.status).toBe(409);
    const untouched = await db.em().fork().findOneOrFail(Account, { accountKey: foreign.accountKey }, { filters: false });
    expect(untouched.accountId).toBe('card-foreign');
    expect(await accountsIn(household)).toHaveLength(1);
  });

  // An unanswered question must not turn into the duplicate it was asked to prevent.
  it('asks again, and adds no second account, when the new connection is reconnected before the question is answered', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    const renewing = await reconnect(household, household.appuser, ended, [visa('card-new')]);
    // Months later the new consent ends, the question still unanswered, and the person reconnects it.
    await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { accessValidUntil: new Date(Date.now() - DAY), status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    const lapsed = await reloadConnection(renewing);

    const renewedAgain = await reconnect(household, household.appuser, lapsed, [visa('card-newer')]);

    expect((await accountsIn(household)).map((account) => account.accountKey)).toEqual([renamed.accountKey]);
    const questions = await questionsOf(household.appuser);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({ connectionId: renewedAgain.enableBankingConnectionKey, lookAlikes: [{ accountKey: renamed.accountKey }] });
    // Its question moved on, and it holds no account: the lapsed connection is retired.
    expect((await reloadConnection(renewing)).deletedAt).toBeInstanceOf(Date);
    expect((await answer(household.appuser, questions[0]?.questionId, { accountKey: renamed.accountKey, choice: 'same_card' })).status).toBe(200);
    expect((await accountsIn(household)).map((account) => [account.accountKey, account.accountId])).toEqual([[renamed.accountKey, 'card-newer']]);
  });

  it('asks once, on the newest connection, when the old connection is reconnected again', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, household.appuser, ended, [visa('card-new')]);

    const again = await reconnect(household, household.appuser, await reloadConnection(ended), [visa('card-again')]);

    expect((await accountsIn(household)).map((account) => account.accountKey)).toEqual([renamed.accountKey]);
    const questions = await questionsOf(household.appuser);
    expect(questions.map((question) => question.connectionId)).toEqual([again.enableBankingConnectionKey]);
  });

  it('drops a question once one of the person\'s accounts is known by the card\'s identifier', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, household.appuser, ended, [visa('card-new')]);
    await db.em().fork().nativeUpdate(Account, { accountKey: renamed.accountKey }, { identificationHash: 'hash-visa' }, { filters: false });

    expect(await questionsOf(household.appuser)).toEqual([]);
  });

  it('lets the person dismiss a question none of whose look-alikes is left, adding nothing', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, household.appuser, ended, [visa('card-new')]);
    await db.em().fork().nativeUpdate(Account, { accountKey: renamed.accountKey }, { deletedAt: new Date() }, { filters: false });
    const [question] = await questionsOf(household.appuser);
    expect(question?.lookAlikes).toEqual([]);

    const dismissed = await answer(household.appuser, question?.questionId, { choice: 'dismiss' });

    expect(dismissed.status).toBe(200);
    expect(dismissed.body).toEqual({ accountKey: null, choice: 'dismiss' });
    expect(await questionsOf(household.appuser)).toEqual([]);
    expect(await accountsIn(household)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('takes no answer for a card once its connection has ended, and asks again at the next Reconnect', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    const renewing = await reconnect(household, household.appuser, ended, [visa('card-new')]);
    const [question] = await questionsOf(household.appuser);
    await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: renewing.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });

    for (const body of [{ choice: 'different' }, { accountKey: renamed.accountKey, choice: 'same_card' }]) {
      const refused = await answer(household.appuser, question?.questionId, body);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('reconnect_card_connection_ended');
    }
    expect((await accountsIn(household)).map((account) => [account.accountKey, account.accountId])).toEqual([[renamed.accountKey, 'card-old']]);
    expect(await questionsOf(household.appuser)).toHaveLength(1);
  });

  it('forgets the question once the person removes the new connection', async () => {
    const household = await seedHousehold(db.em());
    const ended = await endedConnection(household);
    await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    const renewing = await reconnect(household, household.appuser, ended, [visa('card-new')]);

    expect((await banking.as(household.appuser).delete(`/v1/banking/requisition/${renewing.enableBankingConnectionKey}`)).status).toBe(200);

    expect(await questionsOf(household.appuser)).toEqual([]);
    expect(await db.em().fork().count(ReconnectCardQuestion, { enableBankingConnectionKey: renewing }, { filters: false })).toBe(0);
  });

  it('is seen and answered only by the person who owns the connection', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const ended = await endedConnection(household, partner);
    const renamed = await cardOn(household, ended, 'Cartão da Maria', 'card-old');
    await reconnect(household, partner, ended, [visa('card-new')]);
    const [question] = await questionsOf(partner);
    const elsewhere = await seedHousehold(db.em());

    // Neither the household's owner nor another household sees it, or can answer it.
    expect(await questionsOf(household.appuser)).toEqual([]);
    expect(await questionsOf(elsewhere.appuser)).toEqual([]);
    expect((await answer(household.appuser, question?.questionId, { accountKey: renamed.accountKey, choice: 'same_card' })).status).toBe(404);
    expect((await answer(elsewhere.appuser, question?.questionId, { choice: 'different' })).status).toBe(404);

    expect(await accountsIn(household)).toHaveLength(1);
    expect((await accountsIn(household))[0]?.accountId).toBe('card-old');
    expect(await questionsOf(partner)).toHaveLength(1);
  });
});
