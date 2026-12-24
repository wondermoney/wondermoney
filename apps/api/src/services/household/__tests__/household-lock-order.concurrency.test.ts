import { randomUUID } from 'node:crypto';

import { RequestContext } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/email/email', () => ({ sendRenderedEmail: vi.fn(() => Promise.resolve()) }));

import { addAccount, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { AccountStandbyConnection } from '@entity/AccountStandbyConnection';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { HouseholdInvite, HouseholdInviteStatus } from '@entity/HouseholdInvite';
import { Tenant } from '@entity/Tenant';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';
import { TransactionAuditActorType, TransactionAuditEventType, TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { lockTransactionRows } from '@service/transaction/transaction-lock';
import { getRef } from '@utils/em-helpers';
import { ERROR_CODE } from '@utils/errors';

import { acceptInviteAsExistingUser } from '../household-invite.service';
import { leaveOrRemoveMember, transferOwnership } from '../household-membership.service';

const DAY_MS = 86_400_000;
/** Each takes well under a second on a laptop; a busy CI runner is many times slower. */
const RACE_TIMEOUT_MS = 180_000;

/*
 * Changes to who is in a household lock its row, and those that end a member's bank connections move
 * accounts off them. A rule run holds the accounts and then writes rows that point at the household
 * and at the member (`transaction-lock.ts`). Neither may wait for the other in a circle, and changes
 * to the household must still wait for each other. Contention needs a real server: PGlite is a
 * single backend (see `pg-test-db.ts`).
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('changing a household while others write to its accounts', { timeout: RACE_TIMEOUT_MS }, () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  beforeEach(() => {
    // The root EM, as in the API: only that one gives each `RequestContext` its own fork.
    DI.em = db.orm.em;
  });

  /** Resolves once another session waits for a lock, or `settled` says none will. */
  async function someoneWaits(settled: () => boolean) {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const [row] = await db.em().getConnection().execute<{ n: number }[]>("select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
      if ((row?.n ?? 0) > 0 || settled()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('No session waited for a lock');
  }

  /**
   * `first` runs in a transaction, `request` starts, and once it waits (or has finished) the
   * transaction runs `then` and commits. Returns both outcomes: a deadlock shows as a rejection.
   */
  async function overlapping(first: (tx: EntityManager) => Promise<unknown>, request: () => Promise<unknown>, then: (tx: EntityManager) => Promise<unknown> = () => Promise.resolve()) {
    const tx = db.em();
    await tx.begin();
    await first(tx);
    let settled = false;
    const running = Promise.allSettled([RequestContext.create(DI.em, request).finally(() => { settled = true; })]);
    await someoneWaits(() => settled);
    const [mine] = await Promise.allSettled([then(tx).then(() => tx.commit())]);
    if (mine.status === 'rejected') await tx.rollback();
    return { request: (await running)[0], transaction: mine };
  }

  async function connect(em: EntityManager, household: Household, member: Appuser) {
    const connection = em.create(EnableBankingConnection, {
      accessValidUntil: new Date(Date.now() + 30 * DAY_MS), appuserKey: member, aspspCountry: 'PT', aspspName: 'Bank', sessionId: randomUUID(), state: randomUUID(),
      status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    return connection;
  }

  /**
   * Two of the owner's accounts that sync through a partner's connection, with the owner's own
   * standing by. With `twoPartners`, the one who joined first serves the second account.
   */
  async function seedJointAccounts({ twoPartners = false } = {}) {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const accounts = [household.account, await addAccount(em, household, { name: 'Second' })];
    const owners = await connect(em, household, household.appuser);
    const partners = await connect(em, household, partner);
    const serving = [twoPartners ? await connect(em, household, await addPartner(em, household)) : partners, partners];
    for (const [index, account] of accounts.entries()) {
      Object.assign(account, { accountId: `partner-${account.accountKey}`, enableBankingConnectionKey: serving[index] });
      for (const connection of [serving[index]!, owners]) {
        em.create(AccountStandbyConnection, { accountId: `${connection === owners ? 'owner' : 'partner'}-${account.accountKey}`, accountKey: account, appuserKey: connection.appuserKey, enableBankingConnectionKey: connection, tenantKey: household.tenant }, { partial: true });
        await em.flush();
      }
    }
    // A transaction the partner entered, so what is written about it points at them.
    const rows = [];
    for (const account of accounts) rows.push(await addTransaction(em, household, { account, amount: -5, appuser: partner, date: new Date(), status: 'BOOKED' }));
    return { accounts, household, owners, partner, rows };
  }
  type Joint = Awaited<ReturnType<typeof seedJointAccounts>>;

  /** A rule run: it holds the first account, then reaches the second and records what it changed. */
  const ruleRun = ({ household, partner, rows }: Joint) => ({
    first: (tx: EntityManager) => lockTransactionRows(tx, household.tenant.tenantKey, [rows[0]!.transactionKey]),
    then: async (tx: EntityManager) => {
      await lockTransactionRows(tx, household.tenant.tenantKey, rows.map((row) => row.transactionKey));
      for (const row of rows) {
        await TransactionAuditService.log(tx, { accountKey: row.accountKey!.accountKey, actorType: TransactionAuditActorType.SYSTEM, appuserKey: partner.appuserKey, eventType: TransactionAuditEventType.CATEGORIZED, tenantKey: household.tenant.tenantKey, transactionKey: row.transactionKey }, { flush: false });
      }
      await tx.flush();
    },
  });

  async function expectAccountsBackWithOwner({ accounts, owners }: Joint) {
    const stored = await db.em().find(Account, { accountKey: { $in: accounts.map((account) => account.accountKey) } }, { filters: false });
    expect(stored.map((account) => account.enableBankingConnectionKey?.enableBankingConnectionKey)).toEqual([owners.enableBankingConnectionKey, owners.enableBankingConnectionKey]);
  }

  const fulfilled = { request: { status: 'fulfilled' }, transaction: { status: 'fulfilled' } };

  const request = async (household: Household, appuserKey: number) => ({
    tenant: await DI.em.findOneOrFail(Tenant, { tenantKey: household.tenant.tenantKey }),
    user: await DI.em.findOneOrFail(Appuser, { appuserKey }),
  });

  const deleteAccount = async (household: Household, appuserKey: number) =>
    deleteWonderMoneyAccount((await request(household, appuserKey)).user, { adminEmail: vi.fn(), authAdmin: { deleteUser: vi.fn() }, sentry: { captureException: vi.fn() } });

  const leave = async (household: Household, appuserKey: number) => {
    const { tenant, user } = await request(household, appuserKey);
    await leaveOrRemoveMember(DI.em, tenant, user, HouseholdRole.MEMBER, appuserKey);
  };

  it.each([['leaves', leave], ['deletes their account', deleteAccount]])('a member %s during a rule run', async (_label, go) => {
    const joint = await seedJointAccounts();
    const run = ruleRun(joint);

    expect(await overlapping(run.first, () => go(joint.household, joint.partner.appuserKey), run.then)).toMatchObject(fulfilled);

    await expectAccountsBackWithOwner(joint);
    expect(await db.em().count(AppuserTenant, { appuserKey: joint.partner, recordActive: true }, { filters: false })).toBe(0);
  });

  it('the owner deletes their account during a rule run', async () => {
    const joint = await seedJointAccounts({ twoPartners: true });
    const run = ruleRun(joint);

    expect(await overlapping(run.first, () => deleteAccount(joint.household, joint.household.appuser.appuserKey), run.then)).toMatchObject(fulfilled);

    expect(await db.em().count(AppuserTenant, { recordActive: true, tenantKey: joint.household.tenant }, { filters: false })).toBe(0);
  });

  it('hands a household to one of two people when its owner chooses both at once', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const [first, second] = [await addPartner(em, household), await addPartner(em, household)];
    const transfer = (tx: EntityManager, to: Appuser) => transferOwnership(tx, getRef(tx, Tenant, household.tenant.tenantKey), household.appuser, to.appuserKey);

    const outcome = await overlapping((tx) => transfer(tx, first), () => transfer(DI.em, second));

    expect(outcome).toMatchObject({ request: { reason: { code: ERROR_CODE.HOUSEHOLD_OWNER_REQUIRED }, status: 'rejected' }, transaction: { status: 'fulfilled' } });
    const owners = await db.em().find(AppuserTenant, { role: HouseholdRole.OWNER, tenantKey: household.tenant }, { filters: false });
    expect(owners.map((membership) => membership.appuserKey.appuserKey)).toEqual([first.appuserKey]);
  });

  it('refuses to move someone whose first account is still being saved', async () => {
    const em = db.em();
    const [current, target] = [await seedHousehold(em), await seedHousehold(em)];
    await em.nativeDelete(Account, { accountKey: current.account.accountKey }, { filters: false });
    const token = randomUUID();
    em.create(HouseholdInvite, { emailAddress: current.appuser.emailAddress, expiresAt: new Date(Date.now() + DAY_MS), inviterAppuserKey: target.appuser, role: HouseholdRole.MEMBER, status: HouseholdInviteStatus.PENDING, tenantKey: target.tenant, token }, { partial: true });
    await em.flush();

    const outcome = await overlapping((tx) => addAccount(tx, current, { name: 'First' }), async () => {
      const { tenant, user } = await request(current, current.appuser.appuserKey);
      await acceptInviteAsExistingUser(DI.em, user, tenant, token);
    });

    expect(outcome).toMatchObject({ request: { reason: { code: ERROR_CODE.HOUSEHOLD_HAS_DATA }, status: 'rejected' }, transaction: { status: 'fulfilled' } });
    expect(await db.em().count(AppuserTenant, { appuserKey: current.appuser, recordActive: true, tenantKey: current.tenant }, { filters: false })).toBe(1);
  });
});
