import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { TRANSFER_AUDIENCE_CHANGE_QUEUE } from '@app/jobs/transfer-audience-change.queue';
import { handleTransferAudienceChangeJob } from '@app/jobs/transfer-audience-change.worker';
import type { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import householdRoutes from '@route/household';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';
import type { Enqueue } from '@service/queue/enqueue';

import { reconcileTransfers } from '../transfer-matching.service';

/*
 * A transfer pair may only join two accounts the same members can see. Who sees an account changes
 * when its shares change, when it switches between private and shared, and when a member who owns
 * it or has a share leaves, is removed, deletes their account or comes back. Each of those queues
 * matching for the accounts it touched, after it commits: a pair that no longer qualifies
 * dissolves and one that now does forms, without waiting for the next sync.
 */
describe('transfer pairs after a change of who sees an account', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const queued: { data: unknown; queue: string }[] = [];
  const enqueue: Enqueue = {
    send: (queue, data) => { queued.push({ data, queue }); return Promise.resolve('job'); },
    sendAfter: (queue, data) => { queued.push({ data, queue }); return Promise.resolve('job'); },
  };
  const accounts = tenantHttp('/v1/account', accountRoutes, { enqueue });
  const household = tenantHttp('/v1/household', householdRoutes, { enqueue });
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  let sequence = 0;

  /** Work every job the requests queued, as the worker would. */
  async function drain() {
    const jobs = queued.splice(0);
    expect(jobs.length).toBeGreaterThan(0);
    for (const [index, job] of jobs.entries()) {
      expect(job.queue).toBe(TRANSFER_AUDIENCE_CHANGE_QUEUE);
      await handleTransferAudienceChangeJob({ data: job.data, id: `job-${index}` }, { em: db.em() });
    }
  }

  async function type(name: string): Promise<TransactionType> {
    const em = db.em();
    const found = (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    return found;
  }

  /** A household of an owner and a partner, with the transfer types. */
  async function twoMembers() {
    queued.length = 0;
    const em = db.em();
    const seeded = await seedHousehold(em);
    const partner = await addPartner(em, seeded);
    return { household: seeded, owner: seeded.appuser, partner };
  }

  /** A row as the sync stores it: a provider id, DEPOSIT for a credit, PAYMENT for a debit. */
  async function synced(target: Household, account: Account, amount: number, date: string): Promise<Transaction> {
    return addTransaction(db.em(), target, {
      account,
      amount,
      currency: account.currencyKey,
      date: day(date),
      enableBankingTransactionId: `eb-audience-${++sequence}`,
      status: 'BOOKED',
      type: await type(amount >= 0 ? 'DEPOSIT' : 'PAYMENT'),
    });
  }

  /** Matching over the household's whole history, as a sync would run it. */
  async function matchAll(target: Household) {
    await type('TRANSFER_IN');
    await type('TRANSFER_OUT');
    await reconcileTransfers(db.em(), { actorType: TransactionAuditActorType.SYNC, apply: true, source: 'test', tenantKey: target.tenant.tenantKey });
  }

  /** Each row's stored type and counterpart, read fresh. */
  async function stored(...rows: Transaction[]) {
    const found = await db.em().find(Transaction, { transactionKey: { $in: rows.map((row) => row.transactionKey) } }, { filters: false, populate: ['transactionTypeKey'] });
    const byKey = new Map(found.map((row) => [row.transactionKey, row]));
    return rows.map((row) => {
      const current = byKey.get(row.transactionKey);
      return { counterpart: current?.transferCounterpartKey?.transactionKey ?? null, type: current?.transactionTypeKey?.name };
    });
  }

  const paired = (out: Transaction, into: Transaction) => [{ counterpart: into.transactionKey, type: 'TRANSFER_OUT' }, { counterpart: out.transactionKey, type: 'TRANSFER_IN' }];
  const unpaired = (type: string) => ({ counterpart: null, type });

  /*
   * The owner's private accounts: A and B seen by the owner alone, C shared with the partner. Money
   * leaves A on the 3rd; the same amount arrives on B the same day and on C two days later.
   */
  async function ownersPrivateAccounts(options: { aSharedWithPartner?: boolean } = {}) {
    const ctx = await twoMembers();
    const em = db.em();
    const a = await addAccount(em, ctx.household, { isPrivate: true, name: 'A' });
    const b = await addAccount(em, ctx.household, { isPrivate: true, name: 'B' });
    const c = await addAccount(em, ctx.household, { isPrivate: true, name: 'C' });
    await addShare(em, ctx.household, c, ctx.partner);
    if (options.aSharedWithPartner) await addShare(em, ctx.household, a, ctx.partner);
    const out = await synced(ctx.household, a, -100, '2026-07-03');
    const intoB = await synced(ctx.household, b, 100, '2026-07-03');
    const intoC = await synced(ctx.household, c, 100, '2026-07-05');
    return { ...ctx, a, b, c, intoB, intoC, out };
  }

  describe('when an account\'s shares change', () => {
    it('ends a pair across the new line and pairs the account with one now seen by the same members, once a share is added', async () => {
      const ctx = await ownersPrivateAccounts();
      await matchAll(ctx.household);
      expect(await stored(ctx.out, ctx.intoB)).toEqual(paired(ctx.out, ctx.intoB));

      const response = await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: ctx.partner.appuserKey }] });
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));
      expect(await stored(ctx.intoB)).toEqual([unpaired('DEPOSIT')]);
    });

    it('ends a pair across the new line and pairs the account with one now seen by the same members, once a share is removed', async () => {
      const ctx = await ownersPrivateAccounts({ aSharedWithPartner: true });
      await matchAll(ctx.household);
      expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));

      const response = await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [] });
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.intoB)).toEqual(paired(ctx.out, ctx.intoB));
      expect(await stored(ctx.intoC)).toEqual([unpaired('DEPOSIT')]);
    });

    it('queues nothing when only the access of a share changes, since the same members see the account', async () => {
      const ctx = await ownersPrivateAccounts({ aSharedWithPartner: true });

      const response = await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'write', appuserKey: ctx.partner.appuserKey }] });

      expect(response.status).toBe(200);
      expect(queued).toEqual([]);
    });
  });

  describe('when an account switches between private and shared', () => {
    /** The owner's private account A, and money leaving it on the 3rd for the household's shared current account. */
    async function privateAndShared(options: { aPrivate: boolean }) {
      const ctx = await twoMembers();
      const a = await addAccount(db.em(), ctx.household, { isPrivate: options.aPrivate, name: 'A' });
      const out = await synced(ctx.household, a, -250, '2026-07-03');
      const into = await synced(ctx.household, ctx.household.account, 250, '2026-07-03');
      await matchAll(ctx.household);
      return { ...ctx, a, into, out };
    }

    it('pairs a private account\'s rows with the household\'s once it is shared', async () => {
      const ctx = await privateAndShared({ aPrivate: true });
      expect(await stored(ctx.out, ctx.into)).toEqual([unpaired('PAYMENT'), unpaired('DEPOSIT')]);

      const response = await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: false, shares: [] });
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.into)).toEqual(paired(ctx.out, ctx.into));
    });

    it('ends a pair with the household\'s accounts once the account is made private, through the older privacy switch too', async () => {
      const ctx = await privateAndShared({ aPrivate: false });
      expect(await stored(ctx.out, ctx.into)).toEqual(paired(ctx.out, ctx.into));

      const response = await accounts.as(ctx.owner).patch(`/v1/account/${ctx.a.accountKey}`).send({ isPrivate: true });
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.into)).toEqual([unpaired('PAYMENT'), unpaired('DEPOSIT')]);
    });
  });

  describe('when a member leaves or comes back', () => {
    /** A shared with the partner, B not: while the partner is in the household the two are seen by different members. */
    async function seenApartWhilePartnerIsIn() {
      const ctx = await twoMembers();
      const em = db.em();
      const a = await addAccount(em, ctx.household, { isPrivate: true, name: 'A' });
      const b = await addAccount(em, ctx.household, { isPrivate: true, name: 'B' });
      await addShare(em, ctx.household, a, ctx.partner);
      const out = await synced(ctx.household, a, -80, '2026-07-03');
      const into = await synced(ctx.household, b, 80, '2026-07-04');
      await matchAll(ctx.household);
      expect(await stored(out, into)).toEqual([unpaired('PAYMENT'), unpaired('DEPOSIT')]);
      return { ...ctx, into, out };
    }

    it('pairs the accounts the member saw, once nobody but the owner sees them, when the member leaves', async () => {
      const ctx = await seenApartWhilePartnerIsIn();

      const response = await household.as(ctx.partner).delete(`/v1/household/members/${ctx.partner.appuserKey}`);
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.into)).toEqual(paired(ctx.out, ctx.into));
    });

    it('pairs the accounts the member saw, when the owner removes the member', async () => {
      const ctx = await seenApartWhilePartnerIsIn();

      const response = await household.as(ctx.owner).delete(`/v1/household/members/${ctx.partner.appuserKey}`);
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.into)).toEqual(paired(ctx.out, ctx.into));
    });

    it('pairs the accounts the member saw, when the member deletes their own account', async () => {
      const ctx = await seenApartWhilePartnerIsIn();
      const partner = await db.em().findOneOrFail(Appuser, { appuserKey: ctx.partner.appuserKey }, { filters: false });

      await deleteWonderMoneyAccount(partner, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, confirmationEmail: vi.fn(), enqueue, sentry: { captureException: vi.fn() } });
      await drain();

      expect(await stored(ctx.out, ctx.into)).toEqual(paired(ctx.out, ctx.into));
    });

    it('pairs nothing between two accounts nobody in the household sees any more, once both their owners have left', async () => {
      const ctx = await twoMembers();
      const em = db.em();
      const third = await addPartner(em, ctx.household);
      const partnersOwn = await addAccount(em, ctx.household, { isPrivate: true, name: "Partner's", owner: ctx.partner });
      const thirdsOwn = await addAccount(em, ctx.household, { isPrivate: true, name: "Third's", owner: third });
      const out = await synced(ctx.household, partnersOwn, -60, '2026-07-03');
      const into = await synced(ctx.household, thirdsOwn, 60, '2026-07-03');

      expect((await household.as(ctx.partner).delete(`/v1/household/members/${ctx.partner.appuserKey}`)).status).toBe(200);
      expect((await household.as(third).delete(`/v1/household/members/${third.appuserKey}`)).status).toBe(200);
      await drain();

      expect(await stored(out, into)).toEqual([unpaired('PAYMENT'), unpaired('DEPOSIT')]);
    });

    it('ends a pair made while the member was away and pairs the row with one the same members see again, once the member rejoins', async () => {
      const ctx = await ownersPrivateAccounts({ aSharedWithPartner: true });
      // The partner left: their own household is back, and A, B and C are seen by the owner alone.
      const em = db.em();
      const membership = await em.findOneOrFail(AppuserTenant, { appuserKey: { appuserKey: ctx.partner.appuserKey }, tenantKey: { tenantKey: ctx.household.tenant.tenantKey } }, { filters: false });
      membership.recordActive = false;
      membership.deletedAt = new Date();
      await em.flush();
      const home = em.create(Tenant, { ownerAppuserKey: ctx.partner, tentantStatusKey: ctx.household.tenant.tentantStatusKey }, { partial: true });
      em.create(AppuserTenant, { appuserKey: ctx.partner, recordActive: true, role: HouseholdRole.OWNER, tenantKey: home }, { partial: true });
      await em.flush();
      await matchAll(ctx.household);
      expect(await stored(ctx.out, ctx.intoB)).toEqual(paired(ctx.out, ctx.intoB));
      const invite = em.create(HouseholdInvite, {
        emailAddress: ctx.partner.emailAddress,
        expiresAt: new Date(Date.now() + 86_400_000),
        inviterAppuserKey: ctx.owner,
        role: HouseholdRole.MEMBER,
        status: HouseholdInviteStatus.PENDING,
        tenantKey: ctx.household.tenant,
        token: randomUUID(),
      }, { partial: true });
      await em.flush();

      const response = await household.as(ctx.partner).post(`/v1/household/invites/${invite.token}/accept`);
      expect(response.status).toBe(200);
      await drain();

      expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));
      expect(await stored(ctx.intoB)).toEqual([unpaired('DEPOSIT')]);
    });
  });

  describe('what a run reads and changes', () => {
    it('never touches another household', async () => {
      const ctx = await ownersPrivateAccounts();
      await matchAll(ctx.household);
      // Another household's two halves of a transfer, which no run has matched yet.
      const other = await seedHousehold(db.em());
      const otherSavings = await addAccount(db.em(), other, { name: 'Savings' });
      const otherOut = await synced(other, other.account, -100, '2026-07-03');
      const otherIn = await synced(other, otherSavings, 100, '2026-07-03');

      await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: ctx.partner.appuserKey }] });
      await drain();

      expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));
      expect(await stored(otherOut, otherIn)).toEqual([unpaired('PAYMENT'), unpaired('DEPOSIT')]);
    });

    it('matches the household\'s whole history, months away from the changed account\'s rows too', async () => {
      const ctx = await ownersPrivateAccounts();
      await matchAll(ctx.household);
      // Two halves of a transfer between shared accounts, months before anything on A, not matched yet.
      const savings = await addAccount(db.em(), ctx.household, { name: 'Savings' });
      const earlierOut = await synced(ctx.household, ctx.household.account, -40, '2026-03-02');
      const earlierIn = await synced(ctx.household, savings, 40, '2026-03-02');

      await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: ctx.partner.appuserKey }] });
      await drain();

      expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));
      expect(await stored(earlierOut, earlierIn)).toEqual(paired(earlierOut, earlierIn));
    });

    it('queues one job for the household however many of its accounts or members a burst of changes touches', async () => {
      const ctx = await ownersPrivateAccounts();

      await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: ctx.partner.appuserKey }] });
      await accounts.as(ctx.owner).put(`/v1/account/${ctx.b.accountKey}/shares`).send({ isPrivate: false, shares: [] });
      await household.as(ctx.partner).delete(`/v1/household/members/${ctx.partner.appuserKey}`);

      expect(queued.map((job) => job.data)).toEqual(Array.from({ length: 3 }, () => ({ tenantKey: ctx.household.tenant.tenantKey })));
    });
  });
});
