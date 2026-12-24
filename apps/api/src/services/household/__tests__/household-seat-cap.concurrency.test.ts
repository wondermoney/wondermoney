import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/email/email', () => ({ sendRenderedEmail: vi.fn(() => Promise.resolve()) }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import { getRef } from '@utils/em-helpers';
import { ERROR_CODE } from '@utils/errors';

import { consumeInvite, createHouseholdInvite, getInviteForValidation, resendHouseholdInvite, revokeHouseholdInvite } from '../household-invite.service';
import { lockTenant } from '../household-membership.service';

/*
 * The seat cap under contention. A household one seat short of `HOUSEHOLD_MAX_MEMBERS` holds two
 * pending invites (an operator lowered the cap after they were sent), and both people accept at the
 * same moment; or two managers invite, or resend lapsed invites, at once for the last seat. Each
 * count-then-write runs under the household's row lock, so exactly one wins. Contention needs a real server: PGlite is a single
 * backend (see `pg-test-db.ts`).
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('the household seat cap under concurrent requests', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });

  afterEach(() => vi.unstubAllEnvs());

  async function invite(household: Household, email: string): Promise<number> {
    const em = db.em();
    const created = em.create(HouseholdInvite, {
      emailAddress: email, expiresAt: new Date(Date.now() + 86_400_000), inviterAppuserKey: getRef(em, Appuser, household.appuser.appuserKey),
      role: HouseholdRole.MEMBER, status: HouseholdInviteStatus.PENDING, tenantKey: getRef(em, Tenant, household.tenant.tenantKey), token: randomUUID(),
    }, { partial: true });
    await em.flush();
    return created.householdInviteKey;
  }

  async function newUser(household: Household, email: string): Promise<number> {
    const em = db.em();
    const user = em.create(Appuser, { currencyKey: getRef(em, Currency, household.currency.currencyKey), emailAddress: email, externalUserId: randomUUID(), firstName: 'New' }, { partial: true });
    await em.flush();
    return user.appuserKey;
  }

  /** One request's worth of state: its own EM, its own copy of the invite and the new user. */
  async function accept(inviteKey: number, appuserKey: number) {
    const em: EntityManager = db.em();
    const loaded = await em.findOneOrFail(HouseholdInvite, { householdInviteKey: inviteKey }, { populate: ['tenantKey'] });
    const user = await em.findOneOrFail(Appuser, { appuserKey });
    return consumeInvite(em, loaded, user);
  }

  const activeMembers = (household: Household) => db.em().count(AppuserTenant, { recordActive: true, tenantKey: { tenantKey: household.tenant.tenantKey } });

  it('lets exactly one of two accepts take the last seat', async () => {
    vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '3');
    const household = await seedHousehold(db.em());
    await addPartner(db.em(), household);
    const invites = [await invite(household, 'first@example.test'), await invite(household, 'second@example.test')];
    const users = [await newUser(household, 'first@example.test'), await newUser(household, 'second@example.test')];

    const results = await Promise.allSettled(invites.map((key, index) => accept(key, users[index] ?? 0)));

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [refused] = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    expect(refused?.reason).toMatchObject({ code: ERROR_CODE.HOUSEHOLD_FULL, status: 409 });
    expect(await activeMembers(household)).toBe(3);
  });

  it('never seats more people than the cap, however many accept at once', async () => {
    vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '4');
    const household = await seedHousehold(db.em());
    const emails = Array.from({ length: 6 }, (_, index) => `person${index}@example.test`);
    const invites = await Promise.all(emails.map((email) => invite(household, email)));
    const users = await Promise.all(emails.map((email) => newUser(household, email)));

    const results = await Promise.allSettled(invites.map((key, index) => accept(key, users[index] ?? 0)));

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
    expect(await activeMembers(household)).toBe(4);
  });

  it('lets one of two clicks on the same invite join', async () => {
    const household = await seedHousehold(db.em());
    const key = await invite(household, 'twice@example.test');
    const user = await newUser(household, 'twice@example.test');

    const results = await Promise.allSettled([accept(key, user), accept(key, user)]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await activeMembers(household)).toBe(2);
  });

  it('gives the last seat to only one of two invites sent at once', async () => {
    vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '3');
    const household = await seedHousehold(db.em());
    await addPartner(db.em(), household);

    const send = async (email: string) => {
      const em = db.em();
      const owner = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
      const tenant = await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey });
      return createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, email);
    };
    const results = await Promise.allSettled([send('a@example.test'), send('b@example.test'), send('c@example.test')]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await db.em().count(HouseholdInvite, { status: HouseholdInviteStatus.PENDING, tenantKey: { tenantKey: household.tenant.tenantKey } })).toBe(1);
  });

  describe('resending', () => {
    const DAY_MS = 86_400_000;
    const HOLDS_SEAT = { expiresAt: { $gt: new Date() }, status: HouseholdInviteStatus.PENDING };

    async function lapsedInvite(household: Household, email: string): Promise<number> {
      const key = await invite(household, email);
      await db.em().nativeUpdate(HouseholdInvite, { householdInviteKey: key }, { expiresAt: new Date(Date.now() - DAY_MS) });
      return key;
    }

    async function asOwner(household: Household) {
      const em = db.em();
      const owner = await em.findOneOrFail(Appuser, { appuserKey: household.appuser.appuserKey });
      const tenant = await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey });
      return { em, owner, tenant };
    }

    async function resend(household: Household, key: number) {
      const { em, owner, tenant } = await asOwner(household);
      return resendHouseholdInvite(em, owner, tenant, key);
    }

    async function send(household: Household, email: string) {
      const { em, owner, tenant } = await asOwner(household);
      return createHouseholdInvite(em, owner, HouseholdRole.OWNER, tenant, email);
    }

    async function lockWaiters() {
      const [row] = await db.em().getConnection().execute<{ n: number }[]>(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return row?.n ?? 0;
    }

    /** Runs the requests against each other: all are held at the household's lock, then let go at once. */
    async function atOnce(household: Household, requests: (() => Promise<unknown>)[]) {
      let settled = 0;
      let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
      await db.em().transactional(async (tx) => {
        await lockTenant(tx, household.tenant.tenantKey);
        running = Promise.allSettled(requests.map((run) => run().finally(() => { settled += 1; })));
        await vi.waitFor(async () => { expect(settled + await lockWaiters()).toBe(requests.length); }, { interval: 10, timeout: 5000 });
      });
      return await running!;
    }

    const seatsTaken = async (household: Household) =>
      await activeMembers(household) + await db.em().count(HouseholdInvite, { ...HOLDS_SEAT, tenantKey: { tenantKey: household.tenant.tenantKey } });

    function expectOneRefusedAsFull(results: PromiseSettledResult<unknown>[]) {
      const refused = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(refused.map((result) => (result.reason as { code?: string }).code)).toEqual([ERROR_CODE.HOUSEHOLD_FULL]);
    }

    it('gives the last seat to only one of two lapsed invites', async () => {
      vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '2');
      const household = await seedHousehold(db.em());
      const keys = [await lapsedInvite(household, 'one@example.test'), await lapsedInvite(household, 'two@example.test')];

      expectOneRefusedAsFull(await atOnce(household, keys.map((key) => () => resend(household, key))));

      expect(await seatsTaken(household)).toBe(2);
    });

    it('gives the last seat to a lapsed invite or a new one, never both', async () => {
      vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '2');
      const household = await seedHousehold(db.em());
      const key = await lapsedInvite(household, 'one@example.test');

      expectOneRefusedAsFull(await atOnce(household, [() => resend(household, key), () => send(household, 'two@example.test')]));

      expect(await seatsTaken(household)).toBe(2);
    });

    it('gives a lapsed invite no seat while the last one is being accepted', async () => {
      vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '2');
      const household = await seedHousehold(db.em());
      const key = await lapsedInvite(household, 'one@example.test');
      const live = await invite(household, 'two@example.test');
      const user = await newUser(household, 'two@example.test');

      const results = await atOnce(household, [() => resend(household, key), () => accept(live, user)]);

      expectOneRefusedAsFull(results);
      expect(results[1]?.status).toBe('fulfilled');
      expect(await activeMembers(household)).toBe(2);
      expect(await seatsTaken(household)).toBe(2);
    });

    it('leaves an invite accepted when it is resent at the same moment', async () => {
      vi.stubEnv('HOUSEHOLD_MAX_MEMBERS', '2');
      const household = await seedHousehold(db.em());
      const key = await invite(household, 'one@example.test');
      const user = await newUser(household, 'one@example.test');

      const results = await atOnce(household, [() => accept(key, user), () => resend(household, key)]);

      expect(results[0]?.status).toBe('fulfilled');
      expect((await db.em().findOneOrFail(HouseholdInvite, { householdInviteKey: key })).status).toBe(HouseholdInviteStatus.ACCEPTED);
      expect(await seatsTaken(household)).toBe(2);
    });

    const reload = (key: number) => db.em().findOneOrFail(HouseholdInvite, { householdInviteKey: key });
    const revoke = async (em: EntityManager, household: Household, key: number) =>
      revokeHouseholdInvite(em, await em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }), HouseholdRole.OWNER, key);
    /** Opens an invite's link, which marks a lapsed one expired and refuses it. */
    const openLink = (em: EntityManager, token: string) => getInviteForValidation(em, token).then(() => 'valid', () => 'refused');

    /**
     * `second` starts once `first` has written but not committed, and `first` commits when `second`
     * waits for it (or has finished without waiting): what `second` read first may be out of date.
     */
    async function overlapping(first: (tx: EntityManager) => Promise<unknown>, second: () => Promise<unknown>) {
      let settled = false;
      let running: Promise<PromiseSettledResult<unknown>[]> | undefined;
      await db.em().transactional(async (tx) => {
        await first(tx);
        running = Promise.allSettled([second().finally(() => { settled = true; })]);
        await vi.waitFor(async () => { expect(settled || await lockWaiters() > 0).toBe(true); }, { interval: 10, timeout: 5000 });
      });
      const [result] = await running!;
      return result!;
    }

    it('sends a link that works when the old one is marked expired just before', async () => {
      const household = await seedHousehold(db.em());
      const key = await lapsedInvite(household, 'one@example.test');
      const { token } = await reload(key);

      const resent = await overlapping((tx) => openLink(tx, token), () => resend(household, key));

      expect(resent.status).toBe('fulfilled');
      expect((await getInviteForValidation(db.em(), (await reload(key)).token)).email).toBe('one@example.test');
    });

    it('sends a link that works when the old one is opened just after', async () => {
      const household = await seedHousehold(db.em());
      const key = await lapsedInvite(household, 'one@example.test');
      const { token } = await reload(key);
      const { owner, tenant } = await asOwner(household);

      const opened = await overlapping((tx) => resendHouseholdInvite(tx, owner, tenant, key), () => openLink(db.em(), token));

      expect(opened).toMatchObject({ value: 'refused' });
      expect((await getInviteForValidation(db.em(), (await reload(key)).token)).email).toBe('one@example.test');
    });

    it('refuses to resend an invite revoked just before, and leaves one revoked just after revoked', async () => {
      const household = await seedHousehold(db.em());
      const before = await invite(household, 'one@example.test');
      const { token } = await reload(before);

      expect(await overlapping((tx) => revoke(tx, household, before), () => resend(household, before))).toMatchObject({ reason: { status: 409 }, status: 'rejected' });
      expect(await reload(before)).toMatchObject({ status: HouseholdInviteStatus.REVOKED, token });

      const after = await invite(household, 'two@example.test');
      const { owner, tenant } = await asOwner(household);
      expect((await overlapping((tx) => resendHouseholdInvite(tx, owner, tenant, after), () => revoke(db.em(), household, after))).status).toBe('fulfilled');
      expect((await reload(after)).status).toBe(HouseholdInviteStatus.REVOKED);
    });

    it('refuses to revoke an invite accepted just before, and to accept one revoked just before', async () => {
      const household = await seedHousehold(db.em());
      const accepted = await invite(household, 'one@example.test');
      const user = await newUser(household, 'one@example.test');
      const revoked = await overlapping(
        async (tx) => consumeInvite(tx, await tx.findOneOrFail(HouseholdInvite, { householdInviteKey: accepted }, { populate: ['tenantKey'] }), await tx.findOneOrFail(Appuser, { appuserKey: user })),
        () => revoke(db.em(), household, accepted),
      );
      expect(revoked).toMatchObject({ reason: { message: 'This invite is no longer pending', status: 409 }, status: 'rejected' });
      expect((await reload(accepted)).status).toBe(HouseholdInviteStatus.ACCEPTED);

      const ended = await invite(household, 'two@example.test');
      const other = await newUser(household, 'two@example.test');
      expect((await overlapping((tx) => revoke(tx, household, ended), () => accept(ended, other))).status).toBe('rejected');
      expect((await reload(ended)).status).toBe(HouseholdInviteStatus.REVOKED);
      expect(await activeMembers(household)).toBe(2);
    });
  });
});
