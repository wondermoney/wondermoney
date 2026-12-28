import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it } from 'vitest';

import { addAccount, addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { BankSyncFinality, BankSyncFlow, BankSyncIncident, BankSyncResult, BankSyncRolloutMode } from '@entity/BankSyncIncident';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { EnableBankingCredential } from '@entity/EnableBankingCredential';

import { loadConnectionHealth } from '../bank-sync-alert-health.repository';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-09T09:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

describe('loadConnectionHealth', () => {
  const db = useTestDatabase();
  let sequence = 0;

  async function connection(em: EntityManager, household: Household, input: { createdAt?: Date; deleted?: boolean; owner?: Appuser; reconnects?: EnableBankingConnection; status?: EnableBankingConnectionStatus; withAccount?: 'closed' | 'deleted' | 'none' | 'open' } = {}) {
    sequence += 1;
    const owner = input.owner ?? household.appuser;
    const credential = em.create(EnableBankingCredential, {
      applicationId: `app-${sequence}`, appuserKey: owner, encryptionKeyVersion: 1, privateKeyAuthTag: 'tag', privateKeyCiphertext: 'ciphertext', privateKeyIv: 'iv', tenantKey: household.tenant,
    }, { partial: true });
    const created = em.create(EnableBankingConnection, {
      accessValidUntil: new Date(NOW.getTime() + 90 * DAY), appuserKey: owner, aspspCountry: 'PT', aspspName: `Bank ${sequence}`, createdAt: input.createdAt, deletedAt: input.deleted ? daysAgo(1) : undefined,
      enableBankingCredentialKey: credential, reconnectsEnableBankingConnectionKey: input.reconnects, sessionId: `session-${sequence}`, state: `state-${sequence}`, status: input.status ?? EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant,
    }, { partial: true });
    await em.flush();
    const withAccount = input.withAccount ?? 'open';
    if (withAccount !== 'none') {
      const account = await addAccount(em, household, { owner });
      em.assign(account, { closed: withAccount === 'closed', deletedAt: withAccount === 'deleted' ? daysAgo(1) : undefined, enableBankingConnectionKey: created });
      await em.flush();
    }
    return created;
  }

  async function incident(em: EntityManager, conn: EnableBankingConnection, input: { at: Date; code?: string; finality: BankSyncFinality; result: BankSyncResult }) {
    const success = input.result === BankSyncResult.SUCCESS;
    em.create(BankSyncIncident, {
      appuserKey: conn.appuserKey, attempts: 1, createdAt: input.at, errorCategory: success ? undefined : 'provider', errorCode: success ? undefined : (input.code ?? 'account_phase_failed'),
      finality: input.finality, flow: BankSyncFlow.SCHEDULED_REFRESH, incidentId: randomUUID(), requisitionId: conn.sessionId, result: input.result,
      rolloutMode: BankSyncRolloutMode.OFF, successAt: success ? input.at : undefined, updatedAt: input.at,
    }, { partial: true });
    await em.flush();
  }

  const failed = (at: Date, code?: string) => ({ at, code, finality: BankSyncFinality.TERMINAL_FAILURE, result: BankSyncResult.FAILURE });
  const succeeded = (at: Date) => ({ at, finality: BankSyncFinality.TERMINAL_SUCCESS, result: BankSyncResult.SUCCESS });

  it('reports the failures since the last successful sync, from the first one, with the latest code', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const conn = await connection(em, household);
    await incident(em, conn, failed(daysAgo(9), 'authentication'));
    await incident(em, conn, succeeded(daysAgo(5)));
    await incident(em, conn, failed(daysAgo(4), 'timeout'));
    await incident(em, conn, failed(daysAgo(3), 'account_phase_failed'));

    const [row] = await loadConnectionHealth(db.em(), { scope: 'all' });

    expect(row).toMatchObject({ aspspName: conn.aspspName, enableBankingConnectionKey: conn.enableBankingConnectionKey, failureStreak: { latestErrorCode: 'account_phase_failed', since: daysAgo(4) } });
  });

  it('has no streak once a sync succeeds again, and ignores runs still retrying or partly successful', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const recovered = await connection(em, household);
    await incident(em, recovered, failed(daysAgo(4)));
    await incident(em, recovered, succeeded(daysAgo(1)));
    const notFinal = await connection(em, household);
    await incident(em, notFinal, { at: daysAgo(4), finality: BankSyncFinality.NON_TERMINAL, result: BankSyncResult.FAILURE });
    await incident(em, notFinal, { at: daysAgo(3), finality: BankSyncFinality.TERMINAL_FAILURE, result: BankSyncResult.PARTIAL });

    const rows = await loadConnectionHealth(db.em(), { scope: 'all' });

    expect(rows.map((row) => row.failureStreak)).toEqual([null, null]);
  });

  it('counts a finished run short only of accounts the bank no longer has as a successful sync', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const recovered = await connection(em, household);
    await incident(em, recovered, failed(daysAgo(6), 'authentication'));
    await incident(em, recovered, { at: daysAgo(4), code: 'account_unavailable', finality: BankSyncFinality.TERMINAL_FAILURE, result: BankSyncResult.PARTIAL });
    // A new streak starts after it, not from the failures before it.
    const failingAgain = await connection(em, household);
    await incident(em, failingAgain, failed(daysAgo(6), 'authentication'));
    await incident(em, failingAgain, { at: daysAgo(4), code: 'account_unavailable', finality: BankSyncFinality.TERMINAL_FAILURE, result: BankSyncResult.PARTIAL });
    await incident(em, failingAgain, failed(daysAgo(1), 'authentication'));
    // Any other partial run neither starts nor ends a streak.
    const otherPartial = await connection(em, household);
    await incident(em, otherPartial, failed(daysAgo(6), 'authentication'));
    await incident(em, otherPartial, { at: daysAgo(4), code: 'timeout', finality: BankSyncFinality.TERMINAL_FAILURE, result: BankSyncResult.PARTIAL });

    const rows = await loadConnectionHealth(db.em(), { scope: 'all' });

    expect(rows.map((row) => row.failureStreak)).toEqual([
      null,
      { latestErrorCode: 'authentication', since: daysAgo(1) },
      { latestErrorCode: 'authentication', since: daysAgo(6) },
    ]);
  });

  it('leaves out connections that are gone, still pending, or have no account left to sync', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const kept = await connection(em, household, { status: EnableBankingConnectionStatus.EXPIRED });
    await connection(em, household, { deleted: true });
    await connection(em, household, { status: EnableBankingConnectionStatus.CREATED });
    await connection(em, household, { withAccount: 'none' });
    await connection(em, household, { withAccount: 'closed' });
    await connection(em, household, { withAccount: 'deleted' });

    const rows = await loadConnectionHealth(db.em(), { scope: 'all' });

    expect(rows.map((row) => row.enableBankingConnectionKey)).toEqual([kept.enableBankingConnectionKey]);
  });

  it('knows a connection a live reconnect took accounts over from, though one stayed behind on it', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const { CREATED, ERROR, EXPIRED, LINKED } = EnableBankingConnectionStatus;
    const first = () => connection(em, household, { createdAt: daysAgo(180) });
    const accountOn = async (conn: EnableBankingConnection, createdAt: Date, owner = household.appuser) => {
      const account = await addAccount(em, household, { owner });
      em.assign(account, { createdAt, enableBankingConnectionKey: conn });
      await em.flush();
    };
    const reconnect = (reconnects: EnableBankingConnection, input: { createdAt?: Date; deleted?: boolean; owner?: Appuser; status?: EnableBankingConnectionStatus } = {}) =>
      connection(em, household, { createdAt: daysAgo(20), reconnects, withAccount: 'none', ...input });

    const renewed = await first();
    await accountOn(await reconnect(renewed), daysAgo(180));
    // Ended in turn, it alerts about itself.
    const renewedByEnded = await first();
    await accountOn(await reconnect(renewedByEnded, { status: EXPIRED }), daysAgo(180));
    // Renewed again since: the one in between was emptied and retired.
    const renewedTwice = await first();
    await accountOn(await reconnect(await reconnect(renewedTwice, { deleted: true, status: EXPIRED }), { createdAt: daysAgo(10) }), daysAgo(180));

    // Removed since, with what it took; and removed after being renewed in turn.
    const removed = await first();
    await accountOn(await reconnect(removed, { deleted: true }), daysAgo(180));
    const allRemoved = await first();
    await accountOn(await reconnect(await reconnect(allRemoved, { deleted: true }), { createdAt: daysAgo(10), deleted: true }), daysAgo(180));
    // Another login: only accounts the reconnect itself added, also once that one was renewed.
    const unrelated = await first();
    await accountOn(await reconnect(unrelated), daysAgo(19));
    const unrelatedTwice = await first();
    await accountOn(await reconnect(await reconnect(unrelatedTwice, { deleted: true }), { createdAt: daysAgo(10) }), daysAgo(19));
    const empty = await first();
    await reconnect(empty);
    // Left at the bank's page, refused, or somebody else's: nothing was renewed.
    const untouched = await first();
    await accountOn(await reconnect(untouched, { status: CREATED }), daysAgo(180));
    await accountOn(await reconnect(untouched, { deleted: true, status: ERROR }), daysAgo(180));
    await accountOn(await reconnect(untouched, { owner: partner, status: LINKED }), daysAgo(180), partner);
    // The partner's account, served by the person's new connection, was not taken over from theirs.
    await accountOn(await reconnect(untouched), daysAgo(180), partner);

    const rows = await loadConnectionHealth(db.em(), { scope: 'all' });
    const keys = rows.filter((row) => row.renewed).map((row) => row.enableBankingConnectionKey);

    expect(keys).toEqual([renewed, renewedByEnded, renewedTwice].map((conn) => conn.enableBankingConnectionKey));
  });

  it('for a viewer, returns only the connections they own in their household', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const other = await seedHousehold(em);
    const mine = await connection(em, household);
    await connection(em, household, { owner: partner });
    await connection(em, other);
    // The partner's connection carries a private account: nothing about it may reach the owner.
    await em.nativeUpdate(Account, { accountOwnerAppuserKey: partner }, { isPrivate: true });

    const rows = await loadConnectionHealth(db.em(), { appuserKey: household.appuser.appuserKey, scope: 'viewer', tenantKey: household.tenant.tenantKey });

    expect(rows.map((row) => row.enableBankingConnectionKey)).toEqual([mine.enableBankingConnectionKey]);
    expect(rows[0]?.appuserKey).toBe(household.appuser.appuserKey);
  });

  it('reads a single connection for a send to re-check', async () => {
    const em = db.em();
    const household = await seedHousehold(em);
    await connection(em, household);
    const target = await connection(em, household);

    const rows = await loadConnectionHealth(db.em(), { enableBankingConnectionKey: target.enableBankingConnectionKey, scope: 'connection' });

    expect(rows.map((row) => row.enableBankingConnectionKey)).toEqual([target.enableBankingConnectionKey]);
  });
});
