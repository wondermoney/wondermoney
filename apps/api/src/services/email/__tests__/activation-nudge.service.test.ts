import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { handleActivationNudgeJob } from '@app/jobs/activation-nudge.worker';
import type { Account } from '@entity/Account';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { type Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { EnableBankingCredential, EnableBankingCredentialStatus } from '@entity/EnableBankingCredential';
import { SentEmail } from '@entity/SentEmail';
import {
  ACTIVATION_NUDGE_EMAIL_TYPE,
  type ActivationNudgeEmailInput,
  sendActivationNudgeEmail,
  sendActivationNudges,
} from '@service/email/activation-nudge.service';
import { sendBankKeySetupLink } from '@service/email/bank-key-setup-link-email.service';
import { type RenderedEmailInput, type RenderedEmailOutcome, sendRenderedEmail } from '@service/email/email';
import { EmailCategory } from '@service/email/email-preferences';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock('@service/email/email', async (importOriginal) => ({
  ...await importOriginal<typeof import('@service/email/email')>(),
  sendRenderedEmail: vi.fn(),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-30T10:00:00.000Z');
const LIVE_ANALYTICS = { ANALYTICS_OUTBOX_MODE: 'live' } as NodeJS.ProcessEnv;

/** A provider that accepts every message and keeps what it was asked to send. */
function acceptingProvider() {
  const sent: ActivationNudgeEmailInput[] = [];
  return {
    send: (input: ActivationNudgeEmailInput): Promise<RenderedEmailOutcome> => {
      sent.push(input);
      return Promise.resolve({ providerMessageIds: [`message-${sent.length}`], type: 'accepted' });
    },
    sent,
  };
}

/** Signed up `daysAgo` days before {@link NOW}, with the email address verified unless told otherwise. */
async function signedUp(em: EntityManager, appuser: Appuser, daysAgo: number, verified = true): Promise<void> {
  await em.getConnection().execute('update "appuser" set "created_at" = ? where "appuser_key" = ?', [new Date(NOW.getTime() - daysAgo * DAY_MS), appuser.appuserKey]);
  await em.getConnection().execute(
    'insert into "better_auth"."user" ("id", "name", "email", "emailVerified") values (?, ?, ?, ?)',
    [appuser.externalUserId, appuser.firstName ?? '', appuser.emailAddress, verified],
  );
}

/**
 * An Enable Banking key of `appuser`'s made `daysAgo` days before {@link NOW}: by default one
 * WonderMoney generated that waits for its application ID.
 */
async function bankKey(em: EntityManager, appuser: Appuser, daysAgo: number, status = EnableBankingCredentialStatus.PENDING): Promise<EnableBankingCredential> {
  const key = em.create(EnableBankingCredential, {
    applicationId: status === EnableBankingCredentialStatus.PENDING ? null : randomUUID(),
    appuserKey: appuser, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'cipher', privateKeyIv: 'iv', status,
  }, { partial: true });
  await em.flush();
  await em.getConnection().execute('update "enable_banking_credential" set "created_at" = ? where "enable_banking_credential_key" = ?', [new Date(NOW.getTime() - daysAgo * DAY_MS), key.enableBankingCredentialKey]);
  return key;
}

/** A household whose owner signed up `daysAgo` days ago and has added no account yet. */
async function newcomer(em: EntityManager, daysAgo = 2.5, verified = true): Promise<Household> {
  const household = await seedHousehold(em);
  await em.getConnection().execute('delete from "account" where "tenant_key" = ?', [household.tenant.tenantKey]);
  await signedUp(em, household.appuser, daysAgo, verified);
  return household;
}

describe('the activation nudge', () => {
  // From the migrations: whether an address is verified lives in better-auth's own table, which has no entity.
  const db = useTestDatabase({ schema: 'migrations' });

  /** The households the server's shared Enable Banking key covers in this test; none by default. */
  let sharedKeyHouseholds = new Set<number>();
  beforeEach(() => {
    sharedKeyHouseholds = new Set();
  });
  const run = (send: (input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>, now = NOW, env: NodeJS.ProcessEnv = {}) =>
    sendActivationNudges({
      em: db.em(), env: { ...LIVE_ANALYTICS, ...env }, importAvailable: true, mayUseSharedKey: (_em, tenantKey) => Promise.resolve(sharedKeyHouseholds.has(tenantKey)), now, send, spacingMs: 0,
    });
  const nudgeRow = (appuser: Appuser) => db.em().fork().findOne(SentEmail, { appuser: { appuserKey: appuser.appuserKey }, emailType: ACTIVATION_NUDGE_EMAIL_TYPE });

  it("gives the claim back when asking about the server's shared key fails, so a later run sends it", async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    await bankKey(em, appuser, 1);
    const provider = acceptingProvider();
    const attempt = (mayUseSharedKey: () => Promise<boolean>) =>
      sendActivationNudges({ em: db.em(), env: LIVE_ANALYTICS, importAvailable: true, mayUseSharedKey, now: NOW, send: provider.send, spacingMs: 0 });

    expect(await attempt(() => Promise.reject(new Error('connection lost')))).toMatchObject({ due: 1, postponed: 1, sent: 0 });
    expect(await nudgeRow(appuser)).toBeNull();
    expect(await attempt(() => Promise.resolve(false))).toMatchObject({ due: 1, sent: 1 });
  });

  it('withdraws a waiting-key reminder when the household gets data and respects a late opt-out', async () => {
    const em = db.em();
    const first = await newcomer(em, 3);
    const started = await newcomer(em);
    await bankKey(em, started.appuser, 1);
    const paused = await newcomer(em);
    const provider = acceptingProvider();

    await run(async (input) => {
      if (!provider.sent.length) {
        const account = await addAccount(em, started);
        await addTransaction(em, started, { account, amount: -10, date: NOW, status: 'BOOKED' });
        paused.appuser.marketingOptOut = NOW;
        await em.flush();
      }
      return provider.send(input);
    });

    expect(provider.sent.map(({ appuserKey }) => appuserKey)).toEqual([first.appuser.appuserKey]);
  });

  it('goes once to an account with no financial account an hour after it signed up', async () => {
    const { appuser } = await newcomer(db.em());
    const provider = acceptingProvider();

    const first = await run(provider.send);
    const later = await run(provider.send, new Date(NOW.getTime() + DAY_MS));

    expect(first).toMatchObject({ due: 1, sent: 1 });
    expect(later).toMatchObject({ due: 0, sent: 0 });
    expect(provider.sent).toEqual([{ appuserKey: appuser.appuserKey, emailAddress: appuser.emailAddress, emailVerified: true, firstName: 'Owner', importAvailable: true, language: SupportedLanguages.EN, variant: { kind: 'first_account' } }]);
    expect(await nudgeRow(appuser)).toMatchObject({ providerMessageIds: ['message-1'], providerOutcome: 'accepted', status: 'sent' });
  });

  it("is written in the account's language", async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    appuser.language = SupportedLanguages.ES;
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent[0]?.language).toBe(SupportedLanguages.ES);
  });

  it('waits an hour after sign-up, then goes, and lets an account that has been here for days go', async () => {
    const em = db.em();
    const fresh = await newcomer(em, 0.5 / 24);
    await newcomer(em, 4.5);
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent).toEqual([]);

    await run(provider.send, new Date(NOW.getTime() + DAY_MS / 24));
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([fresh.appuser.appuserKey]);
  });

  it('leaves someone in the middle of setting up alone until an hour after their last step', async () => {
    const em = db.em();
    const settingUpKey = await newcomer(em, 2 / 24);
    const key = await bankKey(em, settingUpKey.appuser, 0.25 / 24);
    await em.getConnection().execute('update "enable_banking_credential" set "updated_at" = "created_at" where "enable_banking_credential_key" = ?', [key.enableBankingCredentialKey]);
    const addingAccount = await seedHousehold(em);
    await signedUp(em, addingAccount.appuser, 2 / 24);
    await em.getConnection().execute('update "account" set "created_at" = ? where "account_key" = ?', [new Date(NOW.getTime() - DAY_MS / 96), addingAccount.account.accountKey]);
    const idle = await newcomer(em, 2 / 24);
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([idle.appuser.appuserKey]);

    await run(provider.send, new Date(NOW.getTime() + DAY_MS / 24));
    expect(provider.sent.slice(1).map((input) => [input.appuserKey, input.variant.kind]).toSorted()).toEqual([
      [settingUpKey.appuser.appuserKey, 'bank_key_waiting'], [addingAccount.appuser.appuserKey, 'first_transactions'],
    ].toSorted());
  });

  it("waits an hour after someone last asked for the setup's link by email, whether or not it went, and holds back nobody else", async () => {
    const em = db.em();
    const asked = await newcomer(em, 5 / 24);
    const refused = await newcomer(em, 5 / 24);
    const other = await newcomer(em, 5 / 24);
    const ask = (home: Household, minutesAgo: number, outcome: RenderedEmailOutcome = { providerMessageIds: ['link'], type: 'accepted' }) =>
      sendBankKeySetupLink(em, home.appuser, 'activate', { now: new Date(NOW.getTime() - minutesAgo * 60_000), send: () => Promise.resolve(outcome) });
    // Asked hours ago, then again: the last one counts.
    await ask(asked, 180);
    await ask(asked, 15);
    await ask(refused, 15, { retryable: false, type: 'rejected' });
    const provider = acceptingProvider();

    await run(provider.send);
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([other.appuser.appuserKey]);

    await run(provider.send, new Date(NOW.getTime() + DAY_MS / 24));
    expect(provider.sent.slice(1).map((input) => input.appuserKey).toSorted((a, b) => a - b)).toEqual([asked.appuser.appuserKey, refused.appuser.appuserKey]);
  });

  it('catches up days later with an account a missed run left out', async () => {
    const { appuser } = await newcomer(db.em(), 3.5);
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.appuserKey)).toEqual([appuser.appuserKey]);
  });

  it('skips an account whose household has an account with a transaction, whoever added it and however private it is', async () => {
    const em = db.em();
    const own = await seedHousehold(em);
    await signedUp(em, own.appuser, 2.5);
    await addTransaction(em, own, { amount: -12, date: NOW, status: 'BOOKED' });
    const joined = await newcomer(em, 10);
    const partner = await addPartner(em, joined);
    await signedUp(em, partner, 2.5);
    await addAccount(em, joined, { owner: partner });
    const hidden = await addAccount(em, joined, { isPrivate: true });
    await addTransaction(em, joined, { account: hidden, amount: 40, date: NOW, status: 'BOOKED' });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it("nudges an account whatever another household holds, and never for another household's lack of accounts", async () => {
    const em = db.em();
    const empty = await newcomer(em);
    const full = await seedHousehold(em);
    await signedUp(em, full.appuser, 2.5);
    await addTransaction(em, full, { amount: -12, date: NOW, status: 'BOOKED' });
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.appuserKey)).toEqual([empty.appuser.appuserKey]);
  });

  it('counts an account that was deleted as none', async () => {
    const em = db.em();
    const household = await newcomer(em);
    const account = await addAccount(em, household);
    account.deletedAt = new Date();
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.appuserKey)).toEqual([household.appuser.appuserKey]);
  });

  it('reaches an address nobody confirmed, even when AI requires a verified email', async () => {
    const em = db.em();
    const unconfirmed = await newcomer(em, 2.5, false);
    const provider = acceptingProvider();

    vi.stubEnv('AI_REQUIRES_VERIFIED_EMAIL', 'true');
    try {
      await run(provider.send, NOW, { AI_REQUIRES_VERIFIED_EMAIL: 'true' });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([unconfirmed.appuser.appuserKey]);
  });

  it('counts an accepted generic reminder under the campaign in its link even when a bank key is waiting', async () => {
    const em = db.em();
    const { appuser } = await newcomer(em, 2.5, false);
    await bankKey(em, appuser, 1);
    vi.mocked(sendRenderedEmail).mockReset().mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });

    await run((input) => sendActivationNudgeEmail(input, () => ({ headers: {}, url: 'https://app.example.test/unsubscribe' })));

    const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
    expect(message?.text).toContain('utm_campaign=activation_first_account');
    const events = await db.em().fork().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(events.map((event) => event.properties['campaign'])).toEqual(['activation_first_account']);
  });

  it('skips a deleted or deactivated account, the demo account and a household viewer', async () => {
    const em = db.em();
    const deleted = await newcomer(em);
    deleted.appuser.deletedAt = new Date();
    const inactive = await newcomer(em);
    inactive.appuser.recordActive = false;
    const demo = await newcomer(em);
    demo.appuser.accountType = AppuserAccountType.DEMO;
    const viewed = await newcomer(em, 10);
    const viewer = await addPartner(em, viewed, { role: HouseholdRole.VIEWER });
    await signedUp(em, viewer, 2.5);
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent).toEqual([]);
  });

  it('skips an account that turned off tips to get started, or every optional email', async () => {
    const em = db.em();
    const tipsOff = await newcomer(em);
    em.create(EmailNotificationPreference, { appuserKey: tipsOff.appuser, growthEmailsEnabled: false }, { partial: true });
    const allOff = await newcomer(em);
    allOff.appuser.marketingOptOut = new Date();
    const otherOff = await newcomer(em);
    em.create(EmailNotificationPreference, { appuserKey: otherOff.appuser, budgetAlertsEnabled: false }, { partial: true });
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    expect(provider.sent.map((input) => input.appuserKey)).toEqual([otherOff.appuser.appuserKey]);
  });

  describe('to someone whose bank key waits for activation', () => {
    it('speaks of the waiting key, and of when it lapses, instead of the first account', async () => {
      const em = db.em();
      const waiting = await newcomer(em);
      await bankKey(em, waiting.appuser, 1.5);
      const plain = await newcomer(em);
      const provider = acceptingProvider();

      await run(provider.send);

      const variantOf = (appuser: Appuser) => provider.sent.find((input) => input.appuserKey === appuser.appuserKey)?.variant;
      expect(variantOf(waiting.appuser)).toEqual({ keyExpiresAt: new Date(NOW.getTime() + 5.5 * DAY_MS), kind: 'bank_key_waiting' });
      expect(variantOf(plain.appuser)).toEqual({ kind: 'first_account' });
    });

    it('is still sent once per account, and never again as the other kind', async () => {
      const em = db.em();
      const { appuser } = await newcomer(em);
      await bankKey(em, appuser, 1);
      const provider = acceptingProvider();

      await run(provider.send);
      await em.getConnection().execute('delete from "enable_banking_credential"');
      const later = await run(provider.send, new Date(NOW.getTime() + DAY_MS / 2));

      expect(later.due).toBe(0);
      expect(provider.sent).toHaveLength(1);
      expect(await nudgeRow(appuser)).toMatchObject({ status: 'sent' });
    });

    it('speaks of the first account once the key has lapsed, or when an active key stands beside it', async () => {
      const em = db.em();
      const lapsed = await newcomer(em);
      await bankKey(em, lapsed.appuser, 7.5);
      const replacing = await newcomer(em);
      await bankKey(em, replacing.appuser, 3, EnableBankingCredentialStatus.ACTIVE);
      await bankKey(em, replacing.appuser, 1);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.variant)).toEqual([{ kind: 'first_account' }, { kind: 'first_account' }]);
    });

    it("speaks of the first account where the server's shared key covers the household", async () => {
      const em = db.em();
      const covered = await newcomer(em);
      await bankKey(em, covered.appuser, 1);
      const own = await newcomer(em);
      await bankKey(em, own.appuser, 1);
      sharedKeyHouseholds = new Set([covered.tenant.tenantKey]);
      const provider = acceptingProvider();

      await run(provider.send);

      const variantOf = (appuser: Appuser) => provider.sent.find((input) => input.appuserKey === appuser.appuserKey)?.variant.kind;
      expect(variantOf(covered.appuser)).toBe('first_account');
      expect(variantOf(own.appuser)).toBe('bank_key_waiting');
    });

    it("reads only the person's own keys, never a partner's or another household's", async () => {
      const em = db.em();
      const shared = await newcomer(em);
      const partner = await addPartner(em, shared);
      await bankKey(em, partner, 1);
      const other = await seedHousehold(em);
      await bankKey(em, other.appuser, 1);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([expect.objectContaining({ appuserKey: shared.appuser.appuserKey, variant: { kind: 'first_account' } })]);
    });

    it('records which email was sent for analytics', async () => {
      const em = db.em();
      const waiting = await newcomer(em);
      await bankKey(em, waiting.appuser, 1);
      await newcomer(em);

      await run(acceptingProvider().send);

      const events = await db.em().fork().find(AnalyticsOutbox, { eventName: 'activation_email_sent' });
      expect(events.map((event) => [event.distinctId === waiting.appuser.externalUserId, event.properties['variant']]).toSorted()).toEqual([[false, 'first_account'], [true, 'bank_key_waiting']]);
    });
  });

  describe('to a household whose accounts are all manual and empty', () => {
    /** A household whose owner signed up `daysAgo` days ago and added one manual account, with no transaction yet. */
    async function emptyManual(em: EntityManager, daysAgo = 2.5): Promise<Household> {
      const household = await seedHousehold(em);
      await signedUp(em, household.appuser, daysAgo);
      return household;
    }

    it('speaks of the first transactions, with the account to add them to', async () => {
      const em = db.em();
      const household = await emptyManual(em);
      const second = await addAccount(em, household);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([expect.objectContaining({ appuserKey: household.appuser.appuserKey, variant: { accountKey: household.account.accountKey, kind: 'first_transactions' } })]);
      expect(second.accountKey).toBeGreaterThan(household.account.accountKey);
    });

    it('is sent once per account, as the other kinds are', async () => {
      const em = db.em();
      const { appuser } = await emptyManual(em);
      const provider = acceptingProvider();

      await run(provider.send);
      const later = await run(provider.send, new Date(NOW.getTime() + DAY_MS));

      expect(later.due).toBe(0);
      expect(provider.sent).toHaveLength(1);
      expect(await nudgeRow(appuser)).toMatchObject({ status: 'sent' });
    });

    it('skips a household with a transaction in any account, a hidden one or one in a private account of another member included', async () => {
      const em = db.em();
      const hiddenRow = await emptyManual(em);
      await addTransaction(em, hiddenRow, { amount: -3, date: NOW, hidden: true, status: 'BOOKED' });
      const partners = await emptyManual(em);
      const partner = await addPartner(em, partners);
      const theirs = await addAccount(em, partners, { isPrivate: true, owner: partner });
      await addTransaction(em, partners, { account: theirs, amount: 25, appuser: partner, date: NOW, status: 'BOOKED' });
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });

    it('counts a deleted transaction as none', async () => {
      const em = db.em();
      const household = await emptyManual(em);
      const transaction = await addTransaction(em, household, { amount: -3, date: NOW, status: 'BOOKED' });
      transaction.deletedAt = new Date();
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.variant.kind)).toEqual(['first_transactions']);
    });

    /** Links `account` to a bank the way each provider path records it, with the row it points at. */
    const bankLinks: Record<string, (em: EntityManager, account: Account, owner: Appuser) => Promise<void>> = {
      account_id: async (em, account) => {
        await em.getConnection().execute('update "account" set "account_id" = ? where "account_key" = ?', [`provider-${account.accountKey}`, account.accountKey]);
      },
      bank_connection_key: async (em, account, owner) => {
        const [row] = await em.getConnection().execute<{ key: number }[]>(
          `insert into "bank_connection" ("appuser_key", "provider", "created_at", "updated_at") values (?, 'enable_banking', now(), now()) returning "bank_connection_key" as "key"`, [owner.appuserKey]);
        await em.getConnection().execute('update "account" set "bank_connection_key" = ? where "account_key" = ?', [row?.key, account.accountKey]);
      },
      enable_banking_connection_key: async (em, account, owner) => {
        const [row] = await em.getConnection().execute<{ key: number }[]>(
          `insert into "enable_banking_connection" ("appuser_key", "aspsp_country", "aspsp_name", "state", "created_at", "updated_at") values (?, 'PT', 'Example Bank', ?, now(), now()) returning "enable_banking_connection_key" as "key"`, [owner.appuserKey, randomUUID()]);
        await em.getConnection().execute('update "account" set "enable_banking_connection_key" = ? where "account_key" = ?', [row?.key, account.accountKey]);
      },
      nordigen_requisition_key: async (em, account, owner) => {
        const [row] = await em.getConnection().execute<{ key: number }[]>(
          `insert into "nordigen_requisition" ("appuser_key", "internal_reference", "requisition_id", "status", "created_at", "updated_at") values (?, ?, ?, 'linked', now(), now()) returning "nordigen_requisition_key" as "key"`, [owner.appuserKey, randomUUID(), randomUUID()]);
        await em.getConnection().execute('update "account" set "nordigen_requisition_key" = ? where "account_key" = ?', [row?.key, account.accountKey]);
      },
    };

    it.each(Object.keys(bankLinks))("skips a household with an account linked to a bank by %s, before its first sync, another member's private one included", async (column) => {
      const em = db.em();
      const own = await emptyManual(em);
      await bankLinks[column]?.(em, await addAccount(em, own), own.appuser);
      const partners = await emptyManual(em);
      const partner = await addPartner(em, partners);
      await bankLinks[column]?.(em, await addAccount(em, partners, { isPrivate: true, owner: partner }), partner);
      const control = await emptyManual(em);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.appuserKey)).toEqual([control.appuser.appuserKey]);
    });

    it("skips a household whose account holds an investment portfolio, another member's private one included, and counts a deleted portfolio as none", async () => {
      const em = db.em();
      const linkPortfolio = async (household: Household, account: Account, owner: Appuser, deleted = false) => {
        await em.getConnection().execute(
          `insert into "portfolio" ("name", "currency_key", "tenant_key", "portfolio_owner_appuser_key", "linked_account_key", "account_balance_mode", "deleted_at", "created_at", "updated_at")
           values ('Broker', ?, ?, ?, ?, 'includes_holdings', ?, now(), now())`,
          [household.currency.currencyKey, household.tenant.tenantKey, owner.appuserKey, account.accountKey, deleted ? new Date() : null],
        );
      };
      const own = await emptyManual(em);
      await linkPortfolio(own, own.account, own.appuser);
      const partners = await emptyManual(em);
      const partner = await addPartner(em, partners);
      await linkPortfolio(partners, await addAccount(em, partners, { isPrivate: true, owner: partner }), partner);
      const deleted = await emptyManual(em);
      await linkPortfolio(deleted, deleted.account, deleted.appuser, true);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.appuserKey)).toEqual([deleted.appuser.appuserKey]);
    });

    it('points at an open account, never a closed one, and skips a household whose only empty account is closed', async () => {
      const em = db.em();
      const household = await emptyManual(em);
      household.account.closed = true;
      const open = await addAccount(em, household);
      const onlyClosed = await emptyManual(em);
      onlyClosed.account.closed = true;
      await em.flush();
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => [input.appuserKey, input.variant])).toEqual([[household.appuser.appuserKey, { accountKey: open.accountKey, kind: 'first_transactions' }]]);
    });

    it("nudges a household whatever another household's accounts hold, and points only at its own account", async () => {
      const em = db.em();
      const elsewhere = await seedHousehold(em);
      const empty = await emptyManual(em);
      expect(elsewhere.account.accountKey).toBeLessThan(empty.account.accountKey);
      expect(elsewhere.account.isPrivate).toBe(false);
      const full = await emptyManual(em);
      await addTransaction(em, full, { amount: -12, date: NOW, status: 'BOOKED' });
      const linked = await emptyManual(em);
      await bankLinks['account_id']?.(em, linked.account, linked.appuser);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => [input.appuserKey, input.variant])).toEqual([[empty.appuser.appuserKey, { accountKey: empty.account.accountKey, kind: 'first_transactions' }]]);
    });

    it('points at an account the person can change, never at a private one of another member they cannot', async () => {
      const em = db.em();
      const household = await newcomer(em, 10);
      const partner = await addPartner(em, household);
      await signedUp(em, partner, 2.5);
      await addAccount(em, household, { isPrivate: true });
      const viewOnly = await addAccount(em, household, { isPrivate: true });
      await addShare(em, household, viewOnly, partner, 'read');
      const writable = await addAccount(em, household, { isPrivate: true });
      await addShare(em, household, writable, partner, 'write');
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.variant)).toEqual([{ accountKey: writable.accountKey, kind: 'first_transactions' }]);
    });

    it("skips someone whose household's only accounts are other members' private ones they cannot change", async () => {
      const em = db.em();
      const household = await newcomer(em, 10);
      const partner = await addPartner(em, household);
      await signedUp(em, partner, 2.5);
      const viewOnly = await addAccount(em, household, { isPrivate: true });
      await addShare(em, household, viewOnly, partner, 'read');
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent).toEqual([]);
    });

    it('speaks of a waiting bank key first, when the person needs one', async () => {
      const em = db.em();
      const waiting = await emptyManual(em);
      await bankKey(em, waiting.appuser, 1);
      const provider = acceptingProvider();

      await run(provider.send);

      expect(provider.sent.map((input) => input.variant.kind)).toEqual(['bank_key_waiting']);
    });

    it('records which email was sent for analytics', async () => {
      const em = db.em();
      const { appuser } = await emptyManual(em);

      await run(acceptingProvider().send);

      const events = await db.em().fork().find(AnalyticsOutbox, { eventName: 'activation_email_sent' });
      expect(events.map((event) => [event.distinctId, event.properties['variant']])).toEqual([[appuser.externalUserId, 'first_transactions']]);
    });
  });

  it('records the send for analytics once, with no personal data, and not for someone who objected', async () => {
    const em = db.em();
    const { appuser } = await newcomer(em);
    const objected = await newcomer(em);
    objected.appuser.analyticsObjectedAt = new Date();
    await em.flush();
    const provider = acceptingProvider();

    await run(provider.send);

    const events = await db.em().fork().find(AnalyticsOutbox, { eventName: 'activation_email_sent' });
    expect(provider.sent).toHaveLength(2);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ distinctId: appuser.externalUserId });
    expect(Object.keys(events[0]?.properties ?? {}).toSorted()).toEqual(['$insert_id', 'locale', 'variant']);
    expect(events[0]?.properties['locale']).toBe('EN');
    const sends = await db.em().fork().find(AnalyticsOutbox, { eventName: 'comms_email_sent' });
    expect(sends.map(({ distinctId, properties }) => ({ distinctId, properties }))).toEqual([{
      distinctId: appuser.externalUserId,
      properties: { $insert_id: expect.any(String), campaign: 'activation_first_account', category: 'growth', locale: 'EN' },
    }]);
  });

  it('records a refusal of the address and does not try again', async () => {
    const { appuser } = await newcomer(db.em());
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>().mockResolvedValue({ errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' });

    const first = await run(send);
    const again = await run(send);

    expect(first).toMatchObject({ failed: 1, sent: 0 });
    expect(again.due).toBe(0);
    expect(send).toHaveBeenCalledOnce();
    expect(await nudgeRow(appuser)).toMatchObject({ providerOutcome: 'rejected', status: 'failed', terminalReason: 'smtp_550' });
    expect(await db.em().fork().count(AnalyticsOutbox, { eventName: { $in: ['activation_email_sent', 'comms_email_sent'] } })).toBe(0);
  });

  it("goes on past one mailbox's refusal, and tries that mailbox again on the next run", async () => {
    const em = db.em();
    const full = await newcomer(em, 3);
    const second = await newcomer(em, 2.5);
    const provider = acceptingProvider();
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>(provider.send)
      .mockResolvedValueOnce({ errorCode: 'smtp_552', retryable: false, type: 'rejected' });

    const first = await run(send);
    const next = await run(send);

    expect(first).toMatchObject({ due: 2, postponed: 1, sent: 1, stopped: false });
    expect(next).toMatchObject({ due: 1, sent: 1 });
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([second.appuser.appuserKey, full.appuser.appuserKey]);
  });

  it('goes on past a send that throws', async () => {
    const em = db.em();
    await newcomer(em, 3);
    const second = await newcomer(em, 2.5);
    const provider = acceptingProvider();
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>(provider.send)
      .mockRejectedValueOnce(new Error('render failed'));

    const result = await run(send);

    expect(result).toMatchObject({ postponed: 1, sent: 1, stopped: false });
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([second.appuser.appuserKey]);
  });

  it.each(['rate_limit_exceeded', 'econnection', 'etimedout', 'etls', 'smtp_550_mail_from', 'smtp_password_missing'])('stops at %s, and sends to the same accounts on the next run', async (errorCode) => {
    const em = db.em();
    const first = await newcomer(em, 3);
    const second = await newcomer(em, 2.5);
    const provider = acceptingProvider();
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>(provider.send)
      .mockResolvedValueOnce({ errorCode, retryable: true, type: 'rejected' });

    const stopped = await run(send);
    const retried = await run(send);

    expect(stopped).toMatchObject({ due: 2, postponed: 1, sent: 0, stopped: true });
    expect(retried).toMatchObject({ due: 2, sent: 2 });
    expect(provider.sent.map((input) => input.appuserKey)).toEqual([first.appuser.appuserKey, second.appuser.appuserKey]);
  });

  it('stops after three refusals in a row, whatever their reason', async () => {
    const em = db.em();
    for (const daysAgo of [3.5, 3.2, 3, 2.8, 2.5]) await newcomer(em, daysAgo);
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>()
      .mockResolvedValue({ errorCode: 'internal_server_error', retryable: true, type: 'rejected' });

    const result = await run(send);

    expect(result).toMatchObject({ due: 5, postponed: 3, sent: 0, stopped: true });
    expect(send).toHaveBeenCalledTimes(3);
    expect(await db.em().fork().count(SentEmail, { emailType: ACTIVATION_NUDGE_EMAIL_TYPE })).toBe(0);
  });

  it('never sends again when the answer to a send never came', async () => {
    const { appuser } = await newcomer(db.em());
    const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>().mockResolvedValue({ type: 'unknown' });

    await run(send);
    await run(send);

    expect(send).toHaveBeenCalledOnce();
    expect(await nudgeRow(appuser)).toMatchObject({ providerOutcome: 'unknown', status: 'unknown' });
  });

  describe('the job', () => {
    it('sends with no setting to turn it on', async () => {
      const { appuser } = await newcomer(db.em());
      const provider = acceptingProvider();

      const result = await handleActivationNudgeJob({ em: db.em(), env: { SMTP_HOST: 'smtp.example.test' }, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });

      expect(result).not.toBeNull();
      expect(provider.sent).toHaveLength(1);
      expect(await nudgeRow(appuser)).not.toBeNull();
    });

    it('sends nothing, and keeps the accounts for later, when no email provider is configured', async () => {
      const { appuser } = await newcomer(db.em());

      const result = await handleActivationNudgeJob({ em: db.em(), env: { EMAIL_DRIVER: 'log' }, logger: { info: vi.fn() }, now: NOW });

      expect(result).toBeNull();
      expect(await nudgeRow(appuser)).toBeNull();
    });

    it('fails, for pg-boss to retry, when a run had to stop', async () => {
      await newcomer(db.em());
      const send = vi.fn<(input: ActivationNudgeEmailInput) => Promise<RenderedEmailOutcome>>().mockResolvedValue({ errorCode: 'econnection', retryable: true, type: 'rejected' });

      await expect(handleActivationNudgeJob({ em: db.em(), env: {}, logger: { info: vi.fn() }, now: NOW, send, spacingMs: 0 })).rejects.toThrow(/stopped/);
    });

    it('speaks of a waiting key on a server without a shared Enable Banking key', async () => {
      const em = db.em();
      const { appuser } = await newcomer(em);
      await bankKey(em, appuser, 1);
      const provider = acceptingProvider();

      await handleActivationNudgeJob({ em, env: {}, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });

      expect(provider.sent[0]?.variant.kind).toBe('bank_key_waiting');
    });

    it('leaves out the import step on a server without file storage', async () => {
      await newcomer(db.em());
      const provider = acceptingProvider();

      await handleActivationNudgeJob({ em: db.em(), env: {}, logger: { info: vi.fn() }, now: NOW, send: provider.send, spacingMs: 0 });

      expect(provider.sent[0]?.importAvailable).toBe(false);
    });
  });
});

/** The message the last `sendRenderedEmail` call was given. */
function lastMessage(): RenderedEmailInput {
  const message = vi.mocked(sendRenderedEmail).mock.lastCall?.[0];
  if (!message) throw new Error('No email was sent');
  return message;
}

describe('the activation nudge email', () => {
  const FIRST_ACCOUNT = { kind: 'first_account' } as const;
  const unsubscribe = { headers: { 'List-Unsubscribe': '<https://api.example.test/v1/marketing/email-opt-out?token=T>' }, url: 'https://app.example.test/pt/unsubscribe?token=T' };

  it("links each way to add an account in the account's locale, with the unsubscribe for tips to get started", async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const unsubscribeFor = vi.fn(() => unsubscribe);

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, firstName: 'Ana', importAvailable: true, language: SupportedLanguages.PT, variant: FIRST_ACCOUNT }, unsubscribeFor);

    const message = lastMessage();
    expect(unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.GROWTH, SupportedLanguages.PT);
    expect(message.to).toEqual({ email: 'ana@example.test', name: 'Ana' });
    expect(message.headers).toEqual(unsubscribe.headers);
    expect(message.idempotencyKey).toBe('activation-nudge:v2:7');
    for (const start of ['connect', 'import', 'manual']) expect(message.html).toMatch(new RegExp(`href="[^"]*/pt\\?start=${start}&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_first_account"`));
    expect(message.html).toContain(unsubscribe.url);
    expect(message.text).toContain('Olá Ana');
  });

  it('leaves out the import step when the server cannot import files', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, importAvailable: false, language: SupportedLanguages.EN, variant: FIRST_ACCOUNT }, () => unsubscribe);

    const message = lastMessage();
    expect(message.html).not.toContain('start=import');
    expect(message.html).toContain('start=manual');
  });

  it('opens the bank key setup at its activate step when the key waits, as the same one email with the same unsubscribe', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const unsubscribeFor = vi.fn(() => unsubscribe);
    const keyExpiresAt = new Date('2026-12-05T09:30:00.000Z');

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, firstName: 'Ana', importAvailable: true, language: SupportedLanguages.PT, variant: { keyExpiresAt, kind: 'bank_key_waiting' } }, unsubscribeFor);

    const message = lastMessage();
    expect(unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.GROWTH, SupportedLanguages.PT);
    expect(message.idempotencyKey).toBe('activation-nudge:v2:7');
    expect(message.headers).toEqual(unsubscribe.headers);
    expect(message.html).toMatch(/href="[^"]*\/pt\?bankKeyStep=resume&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_bank_key_waiting"/);
    expect(message.html).not.toContain('start=manual');
    expect(message.text).toContain('5 de dezembro de 2026');
    // The import comes second, after the button to the setup.
    expect(message.html).toMatch(/bankKeyStep=resume[\s\S]*href="[^"]*\/pt\?start=import&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_bank_key_waiting"/);
  });

  it('offers no import beside the waiting key when the server cannot import files', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, importAvailable: false, language: SupportedLanguages.EN, variant: { keyExpiresAt: new Date('2026-12-05T09:30:00.000Z'), kind: 'bank_key_waiting' } }, () => unsubscribe);

    const message = lastMessage();
    expect(message.html).toContain('bankKeyStep=resume');
    expect(message.html).not.toContain('start=import');
    expect(message.text).not.toContain('import a statement');
  });

  it('links a confirmed recipient directly to add or import in the empty account, with the same unsubscribe', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });
    const unsubscribeFor = vi.fn(() => unsubscribe);

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, firstName: 'Ana', importAvailable: true, language: SupportedLanguages.PT, variant: { accountKey: 42, kind: 'first_transactions' } }, unsubscribeFor);

    const message = lastMessage();
    expect(unsubscribeFor).toHaveBeenCalledWith(7, EmailCategory.GROWTH, SupportedLanguages.PT);
    expect(message.idempotencyKey).toBe('activation-nudge:v2:7');
    expect(message.headers).toEqual(unsubscribe.headers);
    for (const start of ['add', 'import']) expect(message.html).toMatch(new RegExp(`href="[^"]*/pt/accounts/42\\?start=${start}&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_first_transactions"`));
    expect(message.html).not.toContain('start=manual');
    expect(message.html).not.toContain('/pt/accounts/42?utm_');
    for (const start of ['add', 'import']) expect(message.text).toContain(`/pt/accounts/42?start=${start}&utm_source=wondermoney&utm_medium=email&utm_campaign=activation_first_transactions`);
    expect(message.text).toContain('Olá Ana');
  });

  it('leaves out the import step for the empty account when the server cannot import files', async () => {
    vi.mocked(sendRenderedEmail).mockResolvedValue({ providerMessageIds: ['m'], type: 'accepted' });

    await sendActivationNudgeEmail({ appuserKey: 7, emailAddress: 'ana@example.test', emailVerified: true, importAvailable: false, language: SupportedLanguages.EN, variant: { accountKey: 42, kind: 'first_transactions' } }, () => unsubscribe);

    const message = lastMessage();
    expect(message.html).not.toContain('start=import');
    expect(message.html).toMatch(/href="[^"]*\/en\/accounts\/42\?start=add&amp;utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=activation_first_transactions"/);
  });
});
