import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, addShare, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { HouseholdRole } from '@entity/AppuserTenant';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Transaction } from '@entity/Transaction';
import accountRoutes from '@route/account';

describe('reviewing the connection of an unavailable account', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/account', accountRoutes);

  async function linkedAccount(role = HouseholdRole.MEMBER) {
    const em = db.em();
    const household = await seedHousehold(em);
    const member = await addPartner(em, household, { role });
    const account = await addAccount(em, household);
    const connection = em.create(EnableBankingConnection, {
      appuserKey: household.appuser, aspspCountry: 'PT', aspspName: 'Example Bank',
      state: 'example-state', status: EnableBankingConnectionStatus.LINKED, tenantKey: household.tenant,
    }, { partial: true });
    account.accountId = 'example-account';
    account.bankUnavailableSince = new Date('2026-12-01T12:00:00Z');
    account.enableBankingConnectionKey = connection;
    await em.flush();
    const path = `/v1/account/${account.accountKey}`;
    return { account, connection, em, household, member, owner: household.appuser, path };
  }

  it('follows the connection serving the account, even when the account owner stays the same', async () => {
    const { account, connection, em, member, owner, path } = await linkedAccount();
    expect((await http.as(owner).get(path)).body).toMatchObject({ canReviewBankConnection: true });
    expect((await http.as(member).get(path)).body).toMatchObject({ account: { myAccess: 'write' }, canReviewBankConnection: false });

    connection.appuserKey = member;
    await em.flush();
    expect((await http.as(owner).get(path)).body).toMatchObject({ account: { myAccess: 'owner' }, canReviewBankConnection: false });
    expect((await http.as(member).get(path)).body).toMatchObject({ canReviewBankConnection: true });

    account.isPrivate = true;
    await em.flush();
    expect((await http.as(member).get(path)).status).toBe(404);
    expect(await em.count(Transaction, {}, { filters: false })).toBe(0);
  });

  it('lets a member review their own connection serving a private account shared for reading', async () => {
    const { account, connection, em, household, member, path } = await linkedAccount();
    account.isPrivate = true;
    connection.appuserKey = member;
    await addShare(em, household, account, member, 'read');
    expect((await http.as(member).get(path)).body).toMatchObject({ account: { myAccess: 'read' }, canReviewBankConnection: true });
  });

  it('withholds review for a viewer even with their own connection', async () => {
    const { connection, em, member, path } = await linkedAccount(HouseholdRole.VIEWER);
    connection.appuserKey = member;
    await em.flush();
    expect((await http.as(member).get(path)).body).toMatchObject({ account: { myAccess: 'read' }, canReviewBankConnection: false });
  });

  it('withdraws the action when the account returns or its connection is removed', async () => {
    const { account, connection, em, owner, path } = await linkedAccount();
    const since = account.bankUnavailableSince;
    account.bankUnavailableSince = undefined;
    await em.flush();
    expect((await http.as(owner).get(path)).body).toMatchObject({ account: { bankUnavailableSince: null }, canReviewBankConnection: false });

    account.bankUnavailableSince = since;
    connection.deletedAt = new Date();
    await em.flush();
    expect((await http.as(owner).get(path)).body).toMatchObject({ account: { bankUnavailableSince: since?.toISOString() }, canReviewBankConnection: false });
  });
});
