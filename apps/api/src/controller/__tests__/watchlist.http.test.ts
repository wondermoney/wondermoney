import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/email/email', () => ({ sendRenderedEmail: vi.fn(() => Promise.resolve()) }));

import { addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { emptyHousehold } from '@app/__tests__/__helpers__/restore-fixtures';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Tenant } from '@entity/Tenant';
import { Watchlist } from '@entity/Watchlist';
import financialMarketsRoutes from '@route/financial-markets';
import { provisionHomeTenant } from '@service/auth/auth-callback.service';
import { acceptInviteAsExistingUser, createHouseholdInvite } from '@service/household/household-invite.service';
import { leaveOrRemoveMember } from '@service/household/household-membership.service';

/*
 * A watchlist belongs to a person in the household they are in: joining another household starts
 * another list, and coming back finds the old one as it was.
 */
describe("a person's watchlist when they change household", () => {
  // The unique constraint that ships is the one in the migrations.
  const db = useTestDatabase({ schema: 'migrations' });
  useRequestContextEm(db);
  const http = tenantHttp('/v1/financial-markets', financialMarketsRoutes);

  let home: { appuser: Appuser; tenant: Tenant };
  let joined: Household;

  beforeEach(async () => {
    home = await emptyHousehold(db.em());
    joined = await seedHousehold(db.em());
  });

  const add = (symbol: string, who = home.appuser) => http.as(who).put(`/v1/financial-markets/watchlist/${symbol}`);
  const remove = (symbol: string) => http.as(home.appuser).delete(`/v1/financial-markets/watchlist/${symbol}`);
  const listed = async (who = home.appuser) => (await http.as(who).get('/v1/financial-markets/watchlist')).body.symbols as string[];
  const userOf = (appuser: Appuser) => db.em().findOneOrFail(Appuser, { appuserKey: appuser.appuserKey });

  async function join() {
    const em = db.em();
    const inviter = await em.findOneOrFail(Appuser, { appuserKey: joined.appuser.appuserKey });
    const tenant = await em.findOneOrFail(Tenant, { tenantKey: joined.tenant.tenantKey });
    const invite = await createHouseholdInvite(em, inviter, HouseholdRole.OWNER, tenant, home.appuser.emailAddress);
    const request = db.em();
    await acceptInviteAsExistingUser(
      request,
      await request.findOneOrFail(Appuser, { appuserKey: home.appuser.appuserKey }),
      await request.findOneOrFail(Tenant, { tenantKey: home.tenant.tenantKey }),
      invite.token,
    );
  }

  /** Leave the joined household and sign in again, which gives back the household they own. */
  async function goHome() {
    const em = db.em();
    const member = await em.findOneOrFail(Appuser, { appuserKey: home.appuser.appuserKey });
    const tenant = await em.findOneOrFail(Tenant, { tenantKey: joined.tenant.tenantKey });
    await leaveOrRemoveMember(em, tenant, member, HouseholdRole.MEMBER, member.appuserKey);
    const signIn = db.em();
    await provisionHomeTenant(signIn, await signIn.findOneOrFail(Appuser, { appuserKey: member.appuserKey }));
  }

  it('lists a symbol added after joining, though the list they left holds it too', async () => {
    await add('AAPL');
    await add('MSFT');
    await join();
    expect(await listed()).toEqual([]);

    for (const symbol of ['aapl', 'AAPL']) expect((await add(symbol)).status).toBe(204);

    expect(await listed()).toEqual(['AAPL']);
  });

  it('gives back the old list as it was, whatever they added or removed in the other household', async () => {
    await add('AAPL');
    await add('MSFT');
    const before = await db.em().find(Watchlist, { tenantKey: { tenantKey: home.tenant.tenantKey } }, { filters: false, orderBy: { watchlistKey: 'asc' } });
    await join();
    await add('AAPL');
    await add('NVDA');
    expect((await remove('AAPL')).status).toBe(204);
    expect(await listed()).toEqual(['NVDA']);

    await goHome();

    expect(await listed()).toEqual(['AAPL', 'MSFT']);
    const after = await db.em().find(Watchlist, { tenantKey: { tenantKey: home.tenant.tenantKey } }, { filters: false, orderBy: { watchlistKey: 'asc' } });
    expect(after.map((row) => [row.watchlistKey, row.symbol, row.createdAt])).toEqual(before.map((row) => [row.watchlistKey, row.symbol, row.createdAt]));

    // Joining once more finds the list they had there.
    await join();
    expect(await listed()).toEqual(['NVDA']);
  });

  it('lists a symbol added again after removing it', async () => {
    await add('AAPL');
    await remove('AAPL');
    expect(await listed()).toEqual([]);

    expect((await add('AAPL')).status).toBe(204);

    expect(await listed()).toEqual(['AAPL']);
  });

  it("keeps each member's list, and each household's, their own", async () => {
    const partner = await userOf(await addPartner(db.em(), joined));
    await add('AAPL');
    await add('AAPL', joined.appuser);
    expect(await listed(partner)).toEqual([]);

    await add('AAPL', partner);
    await add('MSFT', partner);

    expect(await listed(partner)).toEqual(['AAPL', 'MSFT']);
    expect(await listed(joined.appuser)).toEqual(['AAPL']);
    expect(await listed()).toEqual(['AAPL']);
  });
});
