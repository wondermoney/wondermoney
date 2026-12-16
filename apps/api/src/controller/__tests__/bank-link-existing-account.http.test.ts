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

import { addPartner, addShare, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { DI } from '@app/database/di';
import { enableBankingCallback } from '@controller/enable-banking-callback';
import { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { AccountShare, AccountShareAccess } from '@entity/AccountShare';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { BankConnection, BankConnectionStatus } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { ExistingAccountOffer } from '@entity/ExistingAccountOffer';
import { errorHandler } from '@middleware/error-handler';
import bankingRoutes from '@route/banking';
import { accountAccessOf } from '@service/account/account-access';
import scheduler from '@service/account/account-auto-sync-scheduler.service';
import { setAccountShares } from '@service/account/account-share.service';
import { moveAccountTo, promoteStandbyConnections } from '@service/enable-banking/account-standby.service';
import type { Enqueue } from '@service/queue/enqueue';
import { buildEnableBankingInstitutionRecordId, encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';

/*
 * Two members of a household who hold one bank account together each link it from their own bank
 * login. The second link must not store the account, and every transaction, a second time: it is
 * offered the account already in the household, named with the member who linked it and nothing
 * else of it, and the member chooses to use it (gaining access to it) or to add a separate copy.
 */

const KEY_FILE = '/run/secrets/enable_banking_private_key';
const INSTANCE_PEM = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
const BANK = { country: 'PT', name: 'Banco Exemplo' };
const OTHER_BANK = { country: 'PT', name: 'Outro Banco' };
const JOINT_IBAN = 'PT50000201231234567890154';

const jointSession = (uid: string, iban = JOINT_IBAN) => ({ account_id: { iban }, cash_account_type: 'CACC', currency: 'EUR', name: 'Conta Ordenado', uid });

describe('linking a bank account another member already linked', () => {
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

  /** `owner`'s account at `bank`, linked through a live connection of theirs, as a completed link leaves it. */
  async function linkedAccount(household: Household, owner: Appuser, { bank = BANK, closed = false, ended = false, iban = JOINT_IBAN, isPrivate = true, name = 'Conta conjunta' }: { bank?: typeof BANK; closed?: boolean; ended?: boolean; iban?: string; isPrivate?: boolean; name?: string } = {}) {
    sequence += 1;
    const em = db.em().fork();
    const institutionId = buildEnableBankingInstitutionRecordId(bank);
    const institution = await em.findOne(AccountFinancialInstitution, { id: institutionId })
      ?? em.create(AccountFinancialInstitution, { displayName: bank.name, id: institutionId, name: bank.name, provider: AccountFinancialInstitutionProvider.ENABLE_BANKING }, { partial: true });
    // An ended consent: its end date passed, as the scheduler and the connections list read it.
    const accessValidUntil = new Date(Date.now() + (ended ? -1 : 30) * 24 * 60 * 60 * 1000);
    const bankConnection = em.create(BankConnection, {
      accessValidUntil,
      appuserKey: owner,
      externalId: `session-existing-${sequence}`,
      provider: 'enable_banking',
      status: ended ? BankConnectionStatus.EXPIRED : BankConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    const connection = em.create(EnableBankingConnection, {
      accessValidUntil,
      appuserKey: owner,
      aspspCountry: bank.country,
      aspspName: bank.name,
      bankConnectionKey: bankConnection,
      sessionId: `session-existing-${sequence}`,
      state: `state-existing-${sequence}`,
      status: ended ? EnableBankingConnectionStatus.EXPIRED : EnableBankingConnectionStatus.LINKED,
      tenantKey: household.tenant,
    }, { partial: true });
    const account = em.create(Account, {
      accountFinancialInstitutionKey: institution,
      accountId: `uid-existing-${sequence}`,
      accountName: name,
      accountNumber: iban,
      accountOwnerAppuserKey: owner,
      balance: 4321,
      bankConnectionKey: bankConnection,
      closed,
      currencyKey: household.currency,
      enableBankingConnectionKey: connection,
      isPrivate,
      tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return account;
  }

  /** `who` links `bank`, and the bank's session shares `sessionAccounts`. */
  async function link(household: Household, who: Appuser, sessionAccounts: unknown[], bank = BANK) {
    const started = await banking.as(who).post(`/v1/banking/bank/${encodeEnableBankingInstitutionId(bank)}/start`).send({ reconnectConnectionId: null });
    expect(started.status).toBe(200);
    const pending = await db.em().fork().findOneOrFail(EnableBankingConnection, { appuserKey: who, status: EnableBankingConnectionStatus.CREATED, tenantKey: household.tenant }, { filters: false });
    provider.sessionAccounts = sessionAccounts;
    const completed = await request(callbackApp).get('/v1/banking/enable-banking/callback').query({ code: 'consent-code', state: pending.state });
    expect(completed.headers['location']).toContain('enableBankingConnection=success');
    return pending;
  }

  const offersOf = async (who: Appuser) => {
    const response = await banking.as(who).get('/v1/banking/existing-account-offers');
    expect(response.status).toBe(200);
    return response.body.offers as Record<string, unknown>[];
  };
  const choose = (who: Appuser, offerId: unknown, choice: 'add_separate' | 'use_existing') =>
    banking.as(who).post(`/v1/banking/existing-account-offers/${String(offerId)}`).send({ choice });
  const accountsWithIban = (household: Household, iban = JOINT_IBAN) =>
    db.em().fork().find(Account, { accountNumber: iban, deletedAt: null, tenantKey: household.tenant }, { filters: false, orderBy: { accountKey: 'asc' }, populate: ['accountOwnerAppuserKey', 'enableBankingConnectionKey'] });
  const accessOf = (household: Household, who: Appuser, account: Account) =>
    accountAccessOf(db.em().fork(), account.accountKey, { appuserKey: who.appuserKey, tenantKey: household.tenant.tenantKey });
  /** Matching over the household's whole history waiting in the transfer-matching outbox. */
  const wholeHistoryRematches = async (household: Household) => {
    const queued = await db.em().fork().find(BackgroundOperation, { operationType: 'transfer.match', status: BackgroundOperationStatus.QUEUED, tenantKey: household.tenant }, { filters: false });
    return queued.filter((operation) => operation.progress?.['wholeHistory'] === true).length;
  };
  const standbysOf = (account: Account) =>
    db.em().fork().find(AccountStandbyConnection, { accountKey: account }, { filters: false, orderBy: { accountStandbyConnectionKey: 'asc' } });
  /** The bank connections the scheduled sync would fetch now. */
  const dueBankConnections = async () => {
    const payloads: { bankConnectionKey?: string }[] = [];
    // The scheduled scan's first step (`handleAccountAutoSyncScheduleJob`).
    await promoteStandbyConnections(db.em().fork());
    await scheduler.enqueueDueAccountSyncs({
      backgroundOperationService: { attachQueueJob: () => Promise.resolve(true), createQueuedOperation: () => Promise.resolve(undefined) },
      send: (_queue, data) => { payloads.push(data); return Promise.resolve('job'); },
    });
    return payloads.map((payload) => Number(payload.bankConnectionKey)).sort((a, b) => a - b);
  };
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

  it('adds no second account and offers the one already in the household, naming only it and who linked it', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);

    await link(household, partner, [jointSession('uid-partner')]);

    expect((await accountsWithIban(household)).map((account) => account.accountKey)).toEqual([existing.accountKey]);
    const offers = await offersOf(partner);
    expect(offers).toHaveLength(1);
    const [offer] = offers;
    expect(offer).toMatchObject({ existingAccount: { accountName: 'Conta conjunta' }, institutionName: BANK.name, linkedBy: { firstName: 'Owner' } });
    // The private account's money stays out of the offer, and out of the partner's reach until they choose.
    expect(Object.keys(offer ?? {}).sort()).toEqual(['connectionId', 'currency', 'existingAccount', 'ibanEnding', 'institutionName', 'linkedBy', 'offerId', 'sessionAccountName']);
    expect(Object.keys(offer?.['existingAccount'] as object)).toEqual(['accountName']);
    expect(JSON.stringify(offers)).not.toContain('4321');
    expect(await accessOf(household, partner, existing)).toBeNull();
  });

  it('gives read access to the existing private account when the member uses it, without a second copy', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    const chosen = await choose(partner, offer?.['offerId'], 'use_existing');

    expect(chosen.status).toBe(200);
    expect(chosen.body).toEqual({ accountKey: existing.accountKey, choice: 'use_existing' });
    expect((await accountsWithIban(household)).map((account) => account.accountKey)).toEqual([existing.accountKey]);
    expect(await accessOf(household, partner, existing)).toBe('read');
    const [share] = await db.em().fork().find(AccountShare, { accountKey: existing }, { filters: false });
    // Someone new sees it: the household's transfer pairs are matched again, and its owner is told,
    // once, about this share and no other.
    expect(sent.map((job) => job.queue)).toEqual(['account-share.notice']);
    expect(sent.find((job) => job.queue === 'account-share.notice')?.payload).toEqual({ accountShareKey: share?.accountShareKey });
    expect(await wholeHistoryRematches(household)).toBe(1);
    expect(await offersOf(partner)).toEqual([]);
    // The owner's connection is live, so the account keeps syncing through it; the partner's
    // connection is kept and stands by for it.
    expect((await reloadConnection(connection)).deletedAt).toBeFalsy();
    expect(provider.calls).not.toContain('deleteSession');
    const [kept] = await accountsWithIban(household);
    expect(kept?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(existing.enableBankingConnectionKey?.enableBankingConnectionKey);
    expect((await standbysOf(existing)).map((row) => [row.enableBankingConnectionKey.enableBankingConnectionKey, row.accountId])).toEqual([[connection.enableBankingConnectionKey, 'uid-partner']]);
    expect(await dueBankConnections()).toEqual([existing.bankConnectionKey?.bankConnectionKey]);
  });

  it('moves the account onto the member\'s connection when its own has ended, and syncs it from there', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser, { ended: true });
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    const [moved, ...others] = await accountsWithIban(household);
    expect(others).toEqual([]);
    expect(moved?.accountKey).toBe(existing.accountKey);
    expect(moved?.accountOwnerAppuserKey?.appuserKey).toBe(household.appuser.appuserKey);
    expect(moved?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(connection.enableBankingConnectionKey);
    expect(moved?.accountId).toBe('uid-partner');
    // Rows stored under the old session's uid are still found by the sync.
    expect(moved?.legacyStableIdAccountId).toBe(existing.accountId);
    expect(sent.map((job) => job.queue)).toContain('account.initial-sync');
    const partnerBank = (await reloadConnection(connection)).bankConnectionKey?.bankConnectionKey;
    expect(await dueBankConnections()).toEqual([partnerBank]);
  });

  it('syncs the account through the member\'s connection once the owner\'s lapses, and only through it', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    // The owner's consent ends at the bank.
    const em = db.em().fork();
    await em.nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: existing.enableBankingConnectionKey?.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });
    await em.nativeUpdate(BankConnection, { bankConnectionKey: existing.bankConnectionKey?.bankConnectionKey }, { status: BankConnectionStatus.EXPIRED }, { filters: false });

    const partnerBank = (await reloadConnection(connection)).bankConnectionKey?.bankConnectionKey;
    expect(await dueBankConnections()).toEqual([partnerBank]);
    const [moved] = await accountsWithIban(household);
    expect(moved?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(connection.enableBankingConnectionKey);
    expect(moved?.accountId).toBe('uid-partner');
  });

  it('takes the account back off the member\'s connection when the owner stops sharing it with them', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser, { ended: true });
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);
    expect((await accountsWithIban(household))[0]?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(connection.enableBankingConnectionKey);

    await setAccountShares(db.em().fork(), existing.accountKey, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, { isPrivate: true, shares: [] });

    // Back on the owner's own connection, which has ended: it waits there for their Reconnect, and
    // nothing of it syncs through the partner's consent any more.
    const [back] = await accountsWithIban(household);
    expect(back?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(existing.enableBankingConnectionKey?.enableBankingConnectionKey);
    expect(back?.accountId).toBe(existing.accountId);
    expect((await standbysOf(existing)).map((row) => row.appuserKey.appuserKey)).not.toContain(partner.appuserKey);
    expect(await dueBankConnections()).toEqual([]);
  });

  it('stops a live owner\'s account standing by on the member\'s connection once they no longer see it', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    await setAccountShares(db.em().fork(), existing.accountKey, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey }, { isPrivate: true, shares: [] });

    expect(await standbysOf(existing)).toEqual([]);
    expect(await dueBankConnections()).toEqual([existing.bankConnectionKey?.bankConnectionKey]);
  });

  it('leaves an account where it is when someone moved it meanwhile', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser, { ended: true });
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    // Read before the move below, as a scan reads it.
    const stale = await db.em().fork().findOneOrFail(Account, { accountKey: existing.accountKey }, { filters: false });
    // Meanwhile the owner reconnects and their new connection takes the account.
    const renewed = await linkedAccount(household, household.appuser, { iban: 'PT50000201230000000000000' });
    await db.em().fork().nativeUpdate(Account, { accountKey: existing.accountKey }, { accountId: 'uid-owner-renewed', enableBankingConnectionKey: renewed.enableBankingConnectionKey }, { filters: false });

    const em = db.em().fork();
    const theirs = await em.findOneOrFail(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey }, { filters: false });
    expect(await moveAccountTo(em, stale, theirs, 'uid-partner')).toBe(false);

    const [kept] = await accountsWithIban(household);
    expect(kept?.accountId).toBe('uid-owner-renewed');
    expect(kept?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(renewed.enableBankingConnectionKey?.enableBankingConnectionKey);
  });

  it('serves the account again from the member\'s next link of it, without asking again', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    const renewed = await link(household, partner, [jointSession('uid-partner-2')]);

    expect(await offersOf(partner)).toEqual([]);
    expect(await accountsWithIban(household)).toHaveLength(1);
    expect((await standbysOf(existing)).map((row) => row.enableBankingConnectionKey.enableBankingConnectionKey)).toContain(renewed.enableBankingConnectionKey);
  });

  it('forgets what a connection held back or served once the member removes it', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await linkedAccount(household, household.appuser, { iban: 'PT50000201238888888888888', name: 'Poupança' });
    const connection = await link(household, partner, [jointSession('uid-partner'), jointSession('uid-other', 'PT50000201238888888888888')]);
    const offers = await offersOf(partner);
    expect(offers).toHaveLength(2);
    expect((await choose(partner, offers[0]?.['offerId'], 'use_existing')).status).toBe(200);

    expect((await banking.as(partner).delete(`/v1/banking/requisition/${connection.enableBankingConnectionKey}`)).status).toBe(200);

    expect(await db.em().fork().count(ExistingAccountOffer, { enableBankingConnectionKey: connection }, { filters: false })).toBe(0);
    expect(await standbysOf(existing)).toEqual([]);
  });

  it('keeps the member\'s connection and its other accounts when they use the existing one', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    await linkedAccount(household, household.appuser);
    const connection = await link(household, partner, [jointSession('uid-partner'), jointSession('uid-own', 'PT50000201239999999999999')]);

    const own = await accountsWithIban(household, 'PT50000201239999999999999');
    expect(own.map((account) => account.accountOwnerAppuserKey?.appuserKey)).toEqual([partner.appuserKey]);
    const [offer] = await offersOf(partner);
    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    expect((await reloadConnection(connection)).deletedAt).toBeFalsy();
    expect(await accountsWithIban(household, 'PT50000201239999999999999')).toHaveLength(1);
  });

  it('creates no share for an account the household already sees', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser, { isPrivate: false });
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    expect(await accountsWithIban(household)).toHaveLength(1);
    expect(await db.em().fork().count(AccountShare, { accountKey: existing }, { filters: false })).toBe(0);
    expect(await accessOf(household, partner, existing)).toBe('write');
    // Nobody gained access: nobody is told, and nothing is matched again.
    expect(sent.filter((job) => job.queue === 'account-share.notice')).toEqual([]);
    expect(await wholeHistoryRematches(household)).toBe(0);
  });

  it('never lowers a share the member already has', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await addShare(db.em(), household, existing, partner, 'write');
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    expect((await choose(partner, offer?.['offerId'], 'use_existing')).status).toBe(200);

    const shares = await db.em().fork().find(AccountShare, { accountKey: existing }, { filters: false });
    expect(shares.map((share) => share.access)).toEqual([AccountShareAccess.WRITE]);
    expect(sent.filter((job) => job.queue === 'account-share.notice')).toEqual([]);
  });

  it('adds a separate account of the member\'s own when they choose to', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    const chosen = await choose(partner, offer?.['offerId'], 'add_separate');

    expect(chosen.status).toBe(200);
    const accounts = await accountsWithIban(household);
    expect(accounts.map((account) => account.accountOwnerAppuserKey?.appuserKey)).toEqual([household.appuser.appuserKey, partner.appuserKey]);
    const copy = accounts[1];
    expect(chosen.body).toEqual({ accountKey: copy?.accountKey, choice: 'add_separate' });
    expect(copy?.accountId).toBe('uid-partner');
    expect(copy?.enableBankingConnectionKey?.enableBankingConnectionKey).toBe(connection.enableBankingConnectionKey);
    // The existing account stays as it was, and stays hidden from the partner.
    expect(await accessOf(household, partner, existing)).toBeNull();
    expect(await offersOf(partner)).toEqual([]);
    // Nothing synced the new account yet: its first sync is queued.
    expect(sent.map((job) => job.queue)).toEqual(['account.initial-sync']);
  });

  it('says when the member\'s own connection has ended before they add their copy', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    await linkedAccount(household, household.appuser);
    const connection = await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    await db.em().fork().nativeUpdate(EnableBankingConnection, { enableBankingConnectionKey: connection.enableBankingConnectionKey }, { status: EnableBankingConnectionStatus.EXPIRED }, { filters: false });

    const refused = await choose(partner, offer?.['offerId'], 'add_separate');

    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('existing_account_offer_connection_ended');
    expect(await accountsWithIban(household)).toHaveLength(1);
  });

  it('decides an offer once', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    await linkedAccount(household, household.appuser);
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    const [first, second] = await Promise.all([choose(partner, offer?.['offerId'], 'add_separate'), choose(partner, offer?.['offerId'], 'add_separate')]);

    expect([first.status, second.status].sort()).toEqual([200, 404]);
    expect(await accountsWithIban(household)).toHaveLength(2);
  });

  it('is seen and decided only by the member who made the link', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const third = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);

    expect(await offersOf(third)).toEqual([]);
    expect(await offersOf(household.appuser)).toEqual([]);
    expect((await choose(third, offer?.['offerId'], 'use_existing')).status).toBe(404);
    expect(await accessOf(household, third, existing)).toBeNull();
    expect(await offersOf(partner)).toHaveLength(1);
  });

  it('never offers the same IBAN from another household', async () => {
    const household = await seedHousehold(db.em());
    const elsewhere = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const foreign = await linkedAccount(elsewhere, elsewhere.appuser);

    await link(household, partner, [jointSession('uid-partner')]);

    expect(await offersOf(partner)).toEqual([]);
    const mine = await accountsWithIban(household);
    expect(mine.map((account) => account.accountOwnerAppuserKey?.appuserKey)).toEqual([partner.appuserKey]);
    expect((await accountsWithIban(elsewhere)).map((account) => account.accountKey)).toEqual([foreign.accountKey]);
  });

  it('never offers an account at another bank, a closed one, or a private one of a member who left', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const former = await addPartner(db.em(), household);
    await linkedAccount(household, household.appuser, { bank: OTHER_BANK });
    await linkedAccount(household, household.appuser, { closed: true });
    await linkedAccount(household, former);
    const em = db.em().fork();
    const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: former, tenantKey: household.tenant }, { filters: false });
    membership.recordActive = false;
    await em.flush();

    await link(household, partner, [jointSession('uid-partner')]);

    expect(await offersOf(partner)).toEqual([]);
    const owners = (await accountsWithIban(household)).map((account) => account.accountOwnerAppuserKey?.appuserKey);
    expect(owners.filter((owner) => owner === partner.appuserKey)).toHaveLength(1);
  });

  it('refuses to use an account that was removed since the offer, and still lets the member add their own', async () => {
    const household = await seedHousehold(db.em());
    const partner = await addPartner(db.em(), household);
    const existing = await linkedAccount(household, household.appuser);
    await link(household, partner, [jointSession('uid-partner')]);
    const [offer] = await offersOf(partner);
    const em = db.em().fork();
    const removed = await em.findOneOrFail(Account, { accountKey: existing.accountKey }, { filters: false });
    removed.deletedAt = new Date();
    await em.flush();

    const refused = await choose(partner, offer?.['offerId'], 'use_existing');

    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('existing_account_unavailable');
    // The list no longer shows an offer the choice would refuse.
    expect(await offersOf(partner)).toEqual([]);
    expect(await db.em().fork().count(AccountShare, { accountKey: existing }, { filters: false })).toBe(0);
    expect((await choose(partner, offer?.['offerId'], 'add_separate')).status).toBe(200);
    expect(await accountsWithIban(household)).toHaveLength(1);
  });
});
