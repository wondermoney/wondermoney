import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Account } from '@entity/Account';
import { AccountShare } from '@entity/AccountShare';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import { Transaction } from '@entity/Transaction';
import { TransactionAuditActorType } from '@entity/TransactionAuditLog';
import { TransactionType } from '@entity/TransactionType';
import accountRoutes from '@route/account';
import householdRoutes from '@route/household';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';
import type { Enqueue } from '@service/queue/enqueue';

import { recordTransferMatchingAfterAudienceChange } from '../transfer-audience.service';
import { retryPendingTransferMatches } from '../transfer-matching-retry.service';
import { reconcileTransfers } from '../transfer-matching.service';

/*
 * A transfer pair may only join two accounts the same members can see. Who sees an account changes
 * when its shares change, when it switches between private and shared, and when a member who owns
 * it or has a share leaves, is removed, deletes their account or comes back. Each of those records,
 * in its own transaction, that the household is to be matched again, and the scheduled worker's next
 * tick does it: a pair that no longer qualifies dissolves and one that now does forms, without
 * waiting for the next sync. pg-boss refuses every job here, so nothing depends on it.
 */
describe('transfer pairs after a change of who sees an account', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const enqueue: Enqueue = {
    send: () => Promise.reject(new Error('pg-boss is down')),
    sendAfter: () => Promise.reject(new Error('pg-boss is down')),
  };
  const accounts = tenantHttp('/v1/account', accountRoutes, { enqueue });
  const household = tenantHttp('/v1/household', householdRoutes, { enqueue });
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  let sequence = 0;

  /** One tick of the scheduled `transfer.match` worker, which must find matching to do. */
  async function drain() {
    const result = await retryPendingTransferMatches(db.em());
    expect(result.completed).toBeGreaterThan(0);
    expect(result.failed).toBe(0);
    return result;
  }

  /** The household's whole-history matching waiting in the outbox. */
  async function waiting(target: Household): Promise<number> {
    const queued = await db.em().fork().find(BackgroundOperation, { operationType: 'transfer.match', status: BackgroundOperationStatus.QUEUED, tenantKey: target.tenant }, { filters: false });
    return queued.filter((operation) => operation.progress?.['wholeHistory'] === true).length;
  }

  async function type(name: string): Promise<TransactionType> {
    const em = db.em();
    const found = (await em.findOne(TransactionType, { name })) ?? em.create(TransactionType, { displayName: name, name }, { partial: true });
    await em.flush();
    return found;
  }

  /** A household of an owner and a partner, with the transfer types. */
  async function twoMembers() {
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

    it('records nothing when only the access of a share changes, since the same members see the account', async () => {
      const ctx = await ownersPrivateAccounts({ aSharedWithPartner: true });

      const response = await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'write', appuserKey: ctx.partner.appuserKey }] });

      expect(response.status).toBe(200);
      expect(await waiting(ctx.household)).toBe(0);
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

    it('changes nothing, and records nothing, when another part of the same request is refused', async () => {
      // The partner's private account, shared with the owner. The household owner may make it shared,
      // but only its own owner may mark it joint, so the request is refused as a whole.
      const ctx = await twoMembers();
      const partners = await addAccount(db.em(), ctx.household, { isPrivate: true, name: "Partner's", owner: ctx.partner });
      await addShare(db.em(), ctx.household, partners, ctx.owner);

      const response = await accounts.as(ctx.owner).patch(`/v1/account/${partners.accountKey}`).send({ isJoint: true, isPrivate: false });

      expect(response.status).toBe(403);
      const fresh = db.em().fork();
      expect(await fresh.findOneOrFail(Account, { accountKey: partners.accountKey }, { filters: false })).toMatchObject({ isJoint: false, isPrivate: true });
      expect(await fresh.count(AccountShare, { accountKey: partners, deletedAt: null }, { filters: false })).toBe(1);
      expect(await waiting(ctx.household)).toBe(0);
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

      await deleteWonderMoneyAccount(partner, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, confirmationEmail: vi.fn(), sentry: { captureException: vi.fn() } });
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

    it('matches the household once however many of its accounts or members a burst of changes touches', async () => {
      const ctx = await ownersPrivateAccounts();
      await matchAll(ctx.household);

      await accounts.as(ctx.owner).put(`/v1/account/${ctx.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: ctx.partner.appuserKey }] });
      await accounts.as(ctx.owner).put(`/v1/account/${ctx.b.accountKey}/shares`).send({ isPrivate: false, shares: [] });
      await household.as(ctx.partner).delete(`/v1/household/members/${ctx.partner.appuserKey}`);
      expect(await waiting(ctx.household)).toBe(3);

      expect(await drain()).toEqual({ completed: 1, failed: 0 });
      expect(await waiting(ctx.household)).toBe(0);
      expect(await retryPendingTransferMatches(db.em())).toEqual({ completed: 0, failed: 0 });
    });

    it('records nothing for a change that rolls back, and refuses to record outside a transaction', async () => {
      const ctx = await twoMembers();
      const change = { tenantKey: ctx.household.tenant.tenantKey };

      await expect(db.em().fork().transactional(async (tx) => {
        await recordTransferMatchingAfterAudienceChange(tx, change);
        throw new Error('the change failed');
      })).rejects.toThrow('the change failed');
      await expect(recordTransferMatchingAfterAudienceChange(db.em().fork(), change)).rejects.toThrow();

      expect(await waiting(ctx.household)).toBe(0);
    });

    it('matches each household that changed in its own run, and only its own rows', async () => {
      const first = await ownersPrivateAccounts();
      await matchAll(first.household);
      const second = await ownersPrivateAccounts();
      await matchAll(second.household);

      await accounts.as(first.owner).put(`/v1/account/${first.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: first.partner.appuserKey }] });
      await accounts.as(second.owner).put(`/v1/account/${second.a.accountKey}/shares`).send({ isPrivate: true, shares: [{ access: 'read', appuserKey: second.partner.appuserKey }] });

      expect(await drain()).toEqual({ completed: 2, failed: 0 });
      for (const ctx of [first, second]) expect(await stored(ctx.out, ctx.intoC)).toEqual(paired(ctx.out, ctx.intoC));
    });
  });
});
