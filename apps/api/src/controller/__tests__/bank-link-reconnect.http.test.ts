import { generateKeyPairSync } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env['CREDENTIAL_ENCRYPTION_KEY_V1'] = Buffer.alloc(32, 5).toString('base64');
});
vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

/** Enable Banking's API: which calls were made, and the accounts the consented session shares. */
const provider = vi.hoisted(() => ({ calls: [] as string[], sessionAccounts: [] as unknown[] }));
vi.mock('@service/enable-banking/enable-banking-client.service', () => ({
  createEnableBankingClient: () => {
    const record = <T>(method: string, value: T) => { provider.calls.push(method); return Promise.resolve(value); };
    return {
      exchangeSession: () => record('exchangeSession', { access: { validUntil: '2027-06-01T00:00:00.000Z' }, accounts: provider.sessionAccounts, sessionId: `session-new-${provider.calls.length}` }),
      listInstitutions: () => record('listInstitutions', [
        { country: 'PT', logo: '', maximum_consent_validity: 7_776_000, name: 'Banco Exemplo' },
        { country: 'PT', logo: '', maximum_consent_validity: 7_776_000, name: 'Outro Banco' },
      ]),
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
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { errorHandler } from '@middleware/error-handler';
import bankingRoutes from '@route/banking';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId, encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';
import logger from '@utils/logger';

/*
 * Reconnecting a bank is a new consent, and the bank may give every account a new id. An account the
 * bank sends without an IBAN (a card) can then only be recognised by its name, so the link must know
 * which connection the person pressed Reconnect on: only that connection's accounts are taken by
 * name, and a new connection takes none. The choice is made when the link starts, by someone who may
 * reconnect that connection, and is read back at the consent callback, which carries no session.
 */

const KEY_FILE = '/run/secrets/enable_banking_private_key';
const INSTANCE_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
const BANK = { country: 'PT', name: 'Banco Exemplo' };
const BANK_ID = encodeEnableBankingInstitutionId(BANK);
const DAY = 24 * 60 * 60 * 1000;

const visa = (uid: string) => ({ cash_account_type: 'CARD', currency: 'EUR', name: 'Visa Classic', uid });

describe('reconnecting the bank connection the person chose', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const banking = tenantHttp('/v1/banking', bankingRoutes);

  const callbackApp = express();
  callbackApp.use((_req, _res, next) => {
    if (!DI.orm) throw new Error('Test database is not started');
    RequestContext.create(DI.orm.em, next);
  });
  callbackApp.get('/v1/banking/enable-banking/callback', enableBankingCallback);
  callbackApp.use(errorHandler);
  const callback = (state: string) => request(callbackApp).get('/v1/banking/enable-banking/callback').query({ code: 'consent-code', state });

  let sequence = 0;

  /** A connection of `owner` at the bank whose consent the bank has ended. */
  async function endedConnection(household: Household, { bank = BANK, owner = household.appuser }: { bank?: typeof BANK; owner?: Appuser } = {}) {
    sequence += 1;
    const em = db.em().fork();
    const connection = em.create(EnableBankingConnection, {
      accessValidUntil: new Date(Date.now() - DAY),
      appuserKey: owner,
      aspspCountry: bank.country,
      aspspName: bank.name,
      sessionId: `session-old-${sequence}`,
      state: `state-old-${sequence}`,
      status: EnableBankingConnectionStatus.EXPIRED,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return connection;
  }

  /** A card the bank sent without an IBAN, linked through `connection`. */
  async function cardOn(household: Household, connection: EnableBankingConnection, name: string, uid: string) {
    const em = db.em().fork();
    const institutionId = buildEnableBankingInstitutionRecordId(BANK);
    const institution = await em.findOne(AccountFinancialInstitution, { id: institutionId })
      ?? em.create(AccountFinancialInstitution, { displayName: BANK.name, id: institutionId, name: BANK.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    const creditCard = await em.findOne(AccountType, { description: 'CREDIT_CARD' }) ?? em.create(AccountType, { description: 'CREDIT_CARD' }, { partial: true });
    const card = em.create(Account, {
      accountFinancialInstitutionKey: institution,
      accountId: uid,
      accountName: name,
      accountOwnerAppuserKey: connection.appuserKey,
      accountTypeKey: creditCard,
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

  const startLink = (who: Appuser, body?: Record<string, unknown>, query: Record<string, string> = {}) => {
    const started = banking.as(who).post(`/v1/banking/bank/${BANK_ID}/start`).query(query);
    return body === undefined ? started : started.send(body);
  };
  const reload = (account: Account) => db.em().fork().findOneOrFail(Account, { accountKey: account.accountKey }, { filters: false, populate: ['enableBankingConnectionKey'] });
  const reloadConnection = (connection: EnableBankingConnection) => db.em().fork().findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey }, { filters: false });
  const connectionsIn = (household: Household) => db.em().fork().find(EnableBankingConnection, { tenantKey: household.tenant }, { filters: false });
  const cardsIn = (household: Household) => db.em().fork().find(Account, { accountName: 'Visa Classic', deletedAt: null, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' } });
  /** The links started and not completed yet, oldest first, as the bank hands their states back to the callback. */
  const startedStates = async (household: Household) =>
    (await db.em().fork().find(EnableBankingConnection, { status: EnableBankingConnectionStatus.CREATED, tenantKey: household.tenant }, { filters: false, orderBy: { enableBankingConnectionKey: 'asc' } })).map((connection) => connection.state);
  const startedState = async (household: Household) => {
    const [state, ...others] = await startedStates(household);
    expect(others).toEqual([]);
    return state ?? '';
  };
  const warnings = (warn: { mock: { calls: unknown[][] } }, pattern: RegExp) =>
    warn.mock.calls.filter(([, message]) => typeof message === 'string' && pattern.test(message));

  /** Starts a link with `body`, then completes it with the session sharing `sessionAccounts`. */
  async function link(household: Household, who: Appuser, body: Record<string, unknown> | undefined, sessionAccounts: unknown[], query: Record<string, string> = {}) {
    const started = await startLink(who, body, query);
    expect(started.status).toBe(200);
    provider.sessionAccounts = sessionAccounts;
    const completed = await callback(await startedState(household));
    expect(completed.headers['location']).toContain('enableBankingConnection=success');
  }

  beforeEach(() => {
    provider.calls = [];
    provider.sessionAccounts = [];
    keyFiles.files = { [KEY_FILE]: INSTANCE_PEM };
    vi.stubEnv('ENABLE_BANKING_APP_ID', 'instance-app');
    vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY_FILE', KEY_FILE);
    vi.stubEnv('ENABLE_BANKING_PRODUCTION_CONTRACT', 'true');
    vi.stubEnv('BANK_PROVIDERS', 'enable_banking');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('a Reconnect', () => {
    it('reuses the card of the chosen connection, not the same-named card of another ended one', async () => {
      const household = await seedHousehold(db.em());
      const first = await endedConnection(household);
      const firstCard = await cardOn(household, first, 'Visa Classic', 'card-first');
      const chosen = await endedConnection(household);
      const chosenCard = await cardOn(household, chosen, 'Visa Classic', 'card-chosen');

      await link(household, household.appuser, { reconnectConnectionId: chosen.enableBankingConnectionKey }, [visa('card-new')]);

      expect((await cardsIn(household)).map((card) => card.accountKey)).toEqual([firstCard.accountKey, chosenCard.accountKey]);
      expect((await reload(chosenCard)).accountId).toBe('card-new');
      const untouched = await reload(firstCard);
      expect(untouched.accountId).toBe('card-first');
      expect(untouched.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(first.enableBankingConnectionKey);
      expect((await reloadConnection(chosen)).deletedAt).toBeInstanceOf(Date);
      expect((await reloadConnection(first)).deletedAt).toBeFalsy();
    });

    // Two links started for one connection (two tabs, a retry): the first to complete moves its
    // accounts and retires the chosen connection. The second follows the renewal pointer to the
    // connection that renewed it, reuses the card and retires the first, leaving one card and one
    // live connection while never touching an unrelated connection's same-named card.
    it('leaves one card and one live connection when two Reconnect links for the same connection both complete', async () => {
      const household = await seedHousehold(db.em());
      const unrelated = await endedConnection(household);
      const unrelatedCard = await cardOn(household, unrelated, 'Visa Classic', 'card-unrelated');
      const chosen = await endedConnection(household);
      const card = await cardOn(household, chosen, 'Visa Classic', 'card-old');
      for (let started = 0; started < 2; started += 1) {
        expect((await startLink(household.appuser, { reconnectConnectionId: chosen.enableBankingConnectionKey })).status).toBe(200);
      }
      const [firstState, secondState] = await startedStates(household);
      const checking = (uid: string) => ({ account_id: { iban: 'PT50000201231234567890154' }, currency: 'EUR', name: 'Checking', uid });
      provider.sessionAccounts = [checking('chk-first-link'), visa('card-first-link')];
      await callback(firstState ?? '');
      const firstRenewingKey = (await reload(card)).enableBankingConnectionKey?.enableBankingConnectionKey;
      expect(firstRenewingKey).toBeDefined();
      expect((await reloadConnection(chosen)).deletedAt).toBeInstanceOf(Date);

      provider.sessionAccounts = [checking('chk-second-link'), visa('card-second-link')];
      const completed = await callback(secondState ?? '');

      expect(completed.headers['location']).toContain('enableBankingConnection=success');
      // Only the original card for `chosen` plus the untouched unrelated card exist.
      expect((await cardsIn(household)).map((row) => row.accountKey)).toEqual([unrelatedCard.accountKey, card.accountKey]);
      const reused = await reload(card);
      expect(reused.accountId).toBe('card-second-link');
      const secondRenewingKey = reused.enableBankingConnectionKey?.enableBankingConnectionKey;
      expect(secondRenewingKey).toBeDefined();
      expect(secondRenewingKey).not.toBe(firstRenewingKey);
      // Both `chosen` and the first renewing connection are retired; only `second` (plus `unrelated`) stays live.
      const liveConnections = (await connectionsIn(household)).filter((connection) => !connection.deletedAt);
      expect(liveConnections.map((connection) => connection.enableBankingConnectionKey).sort((a, b) => a - b)).toEqual(
        [unrelated.enableBankingConnectionKey, secondRenewingKey ?? -1].sort((a, b) => a - b),
      );
      const untouched = await reload(unrelatedCard);
      expect(untouched.accountId).toBe('card-unrelated');
      expect(untouched.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(unrelated.enableBankingConnectionKey);
    });

    it('takes no card by name when the chosen connection was removed rather than renewed before the callback', async () => {
      const household = await seedHousehold(db.em());
      const unrelated = await endedConnection(household);
      const unrelatedCard = await cardOn(household, unrelated, 'Visa Classic', 'card-unrelated');
      const chosen = await endedConnection(household);
      await cardOn(household, chosen, 'Visa Classic', 'card-old');
      expect((await startLink(household.appuser, { reconnectConnectionId: chosen.enableBankingConnectionKey })).status).toBe(200);
      const state = await startedState(household);
      await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: chosen.enableBankingConnectionKey }, { deletedAt: new Date() });
      const warn = vi.spyOn(logger, 'warn');

      provider.sessionAccounts = [visa('card-after-removal')];
      const completed = await callback(state);

      expect(completed.headers['location']).toContain('enableBankingConnection=success');
      expect((await reload(unrelatedCard)).accountId).toBe('card-unrelated');
      expect(warnings(warn, /removed or retired since the link started/)).toHaveLength(1);
      warn.mockRestore();
    });

    it('does not take a same-named card from a connection the person did not choose', async () => {
      const household = await seedHousehold(db.em());
      const other = await endedConnection(household);
      const otherCard = await cardOn(household, other, 'Visa Classic', 'card-other');
      const chosen = await endedConnection(household);
      await cardOn(household, chosen, 'Mastercard Gold', 'card-chosen');

      await link(household, household.appuser, { reconnectConnectionId: chosen.enableBankingConnectionKey }, [visa('card-new')]);

      // The new card waits for the person to say whether it is the chosen connection's card.
      expect(await cardsIn(household)).toHaveLength(1);
      const untouched = await reload(otherCard);
      expect(untouched.accountId).toBe('card-other');
      expect(untouched.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(other.enableBankingConnectionKey);
    });
  });

  describe('a new connection', () => {
    it('never takes an existing account by its name', async () => {
      const household = await seedHousehold(db.em());
      const ended = await endedConnection(household);
      const card = await cardOn(household, ended, 'Visa Classic', 'card-old');

      const warn = vi.spyOn(logger, 'warn');

      await link(household, household.appuser, { reconnectConnectionId: null }, [visa('card-new')]);

      expect(await cardsIn(household)).toHaveLength(2);
      expect((await reload(card)).accountId).toBe('card-old');
      expect((await reloadConnection(ended)).deletedAt).toBeFalsy();
      // Both cards are kept, and the log names the look-alike for whoever sorts it out.
      expect(warnings(warn, /possible duplicate/)).toHaveLength(1);
      warn.mockRestore();
    });

    it('never takes one by name when the web app sends no choice at all', async () => {
      const household = await seedHousehold(db.em());
      const card = await cardOn(household, await endedConnection(household), 'Visa Classic', 'card-old');

      await link(household, household.appuser, undefined, [visa('card-new')]);

      expect(await cardsIn(household)).toHaveLength(2);
      expect((await reload(card)).accountId).toBe('card-old');
    });
  });

  describe('a connection the person may not reconnect', () => {
    /** Each case: the household starting the link, who starts it, and the connection they name. */
    it.each<[string, () => Promise<{ household: Household; reconnectConnectionId: number; who: Appuser }>]>([
      ['belongs to another household', async () => {
        const theirs = await endedConnection(await seedHousehold(db.em()));
        const household = await seedHousehold(db.em());
        return { household, reconnectConnectionId: theirs.enableBankingConnectionKey, who: household.appuser };
      }],
      ['was made by another member of the household', async () => {
        const household = await seedHousehold(db.em());
        const owners = await endedConnection(household);
        return { household, reconnectConnectionId: owners.enableBankingConnectionKey, who: await addPartner(db.em(), household) };
      }],
      ['is a connection to another bank', async () => {
        const household = await seedHousehold(db.em());
        const elsewhere = await endedConnection(household, { bank: { country: 'PT', name: 'Outro Banco' } });
        return { household, reconnectConnectionId: elsewhere.enableBankingConnectionKey, who: household.appuser };
      }],
      // The same person, now acting in another household, cannot renew their connection in the first.
      ['is the person\'s own connection in a household they no longer act in', async () => {
        const first = await seedHousehold(db.em());
        const theirs = await endedConnection(first);
        const household = await seedHousehold(db.em());
        const em = db.em().fork();
        await em.nativeUpdate(AppuserTenant, { appuserKey: first.appuser, tenantKey: first.tenant }, { recordActive: false });
        em.create(AppuserTenant, { appuserKey: first.appuser, recordActive: true, role: HouseholdRole.MEMBER, tenantKey: household.tenant }, { partial: true });
        await em.flush();
        return { household, reconnectConnectionId: theirs.enableBankingConnectionKey, who: first.appuser };
      }],
      ['has been removed', async () => {
        const household = await seedHousehold(db.em());
        const removed = await endedConnection(household);
        await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: removed.enableBankingConnectionKey }, { deletedAt: new Date() });
        return { household, reconnectConnectionId: removed.enableBankingConnectionKey, who: household.appuser };
      }],
    ])('is not found when it %s, and nothing reaches the bank', async (_case, arrange) => {
      const { household, reconnectConnectionId, who } = await arrange();

      const response = await startLink(who, { reconnectConnectionId });

      expect(response.status).toBe(404);
      expect(response.body).not.toHaveProperty('redirectUrl');
      expect((await connectionsIn(household)).filter((connection) => connection.status === EnableBankingConnectionStatus.CREATED)).toEqual([]);
      expect(provider.calls).not.toContain('startAuthorization');
    });
  });

  // Mobile builds already in the stores start every link, Reconnect included, without saying which
  // connection it renews. Until they are gone, such a link renews the one connection to the bank that
  // is waiting for a Reconnect, when there is exactly one.
  describe('a mobile build that does not send the choice', () => {
    const MOBILE = { returnTo: 'mobile' };

    it('reuses the card of the only connection to the bank waiting for a Reconnect', async () => {
      const household = await seedHousehold(db.em());
      const ended = await endedConnection(household);
      const card = await cardOn(household, ended, 'Visa Classic', 'card-old');

      await link(household, household.appuser, undefined, [visa('card-new')], MOBILE);

      expect(await cardsIn(household)).toHaveLength(1);
      expect((await reload(card)).accountId).toBe('card-new');
    });

    it('takes no card by name when two connections to the bank wait for a Reconnect', async () => {
      const household = await seedHousehold(db.em());
      const first = await cardOn(household, await endedConnection(household), 'Visa Classic', 'card-first');
      const second = await cardOn(household, await endedConnection(household), 'Mastercard Gold', 'card-second');

      await link(household, household.appuser, undefined, [visa('card-new')], MOBILE);

      expect(await cardsIn(household)).toHaveLength(2);
      expect((await reload(first)).accountId).toBe('card-first');
      expect((await reload(second)).accountId).toBe('card-second');
    });

    // A consent that ends soon still syncs: it may be another login at the bank that this link adds.
    it.each([['syncs', 90], ['syncs and ends soon', 3]])('takes no card by name from a connection that still %s', async (_case, daysLeft) => {
      const household = await seedHousehold(db.em());
      const live = await endedConnection(household);
      await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: live.enableBankingConnectionKey }, { accessValidUntil: new Date(Date.now() + daysLeft * DAY), status: EnableBankingConnectionStatus.LINKED });
      const card = await cardOn(household, live, 'Visa Classic', 'card-old');

      await link(household, household.appuser, undefined, [visa('card-new')], MOBILE);

      expect(await cardsIn(household)).toHaveLength(2);
      expect((await reload(card)).accountId).toBe('card-old');
    });
  });
});
