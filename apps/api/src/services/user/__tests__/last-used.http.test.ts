import { RequestContext } from '@mikro-orm/postgresql';
import express, { Router } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import type { ApiTokenScope } from '@entity/ApiToken';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { requireCalendarFeedToken } from '@middleware/calendar-feed';
import { requireMcpToken } from '@middleware/mcp-auth';
import { CALENDAR_FEED_TOKEN_SCOPE, createApiToken } from '@service/api-token/api-token.service';

import { recordLastUsed } from '../last-used';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

/*
 * The day a person last used WonderMoney, through the real authentication of each client.
 */
describe('the last day of use', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const answer = Router().get('/', (_req, res) => { res.json({ ok: true }); });
  const http = tenantHttp('/v1/account', answer);
  const query = (sql: string, params: unknown[] = []) => db.em().getConnection().execute<{ day: null | string; version: string }[]>(sql, params);
  /** The recorded day, and the row's version, which changes with every write. */
  const recorded = async (appuser: Appuser) => (await query('select "last_used_on"::text as "day", "xmin"::text as "version" from "appuser" where "appuser_key" = ?', [appuser.appuserKey]))[0];
  const tokenFor = async (home: Household, scopes: ApiTokenScope[]) =>
    (await createApiToken({ appuser: home.appuser, expiresInDays: 30, name: 'Client', scopes, tenant: home.tenant }, db.em())).token;
  /** One route behind the middleware of a client that does not go through the tenant stack. */
  const behind = (middleware: express.RequestHandler) => {
    const app = express();
    app.use((_req, _res, next) => { RequestContext.create(db.orm.em, next); });
    app.use('/', middleware, answer);
    return request(app);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(Date.now()), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const today = () => new Date().toISOString().slice(0, 10);

  it('is recorded for a signed-in session, which the web and the mobile app both use', async () => {
    const home = await seedHousehold(db.em());
    expect((await recorded(home.appuser))?.day).toBeNull();

    expect((await http.as(home.appuser).get('/v1/account')).status).toBe(200);

    expect((await recorded(home.appuser))?.day).toBe(today());
  });

  it('is recorded for a personal API token', async () => {
    const home = await seedHousehold(db.em());

    expect((await http.asToken(await tokenFor(home, ['read'])).get('/v1/account')).status).toBe(200);

    expect((await recorded(home.appuser))?.day).toBe(today());
  });

  it('is recorded for an AI client', async () => {
    const home = await seedHousehold(db.em());

    const response = await behind(requireMcpToken).get('/').set('Authorization', `Bearer ${await tokenFor(home, ['mcp:read'])}`);

    expect(response.status).toBe(200);
    expect((await recorded(home.appuser))?.day).toBe(today());
  });

  it('is not recorded when a calendar app polls the calendar feed', async () => {
    const home = await seedHousehold(db.em());

    const response = await behind(requireCalendarFeedToken).get(`/?token=${await tokenFor(home, [CALENDAR_FEED_TOKEN_SCOPE])}`);

    expect(response.status).toBe(200);
    expect((await recorded(home.appuser))?.day).toBeNull();
  });

  it('is written once a day, and moves on the next day', async () => {
    const home = await seedHousehold(db.em());
    await http.as(home.appuser).get('/v1/account');
    const first = await recorded(home.appuser);

    await http.as(home.appuser).get('/v1/account');
    expect(await recorded(home.appuser)).toEqual(first);

    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    await http.as(home.appuser).get('/v1/account');
    expect((await recorded(home.appuser))?.day).toBe(today());
    expect(today()).not.toBe(first?.day);
  });

  it('never moves back, and leaves the demo account and a deleted one alone', async () => {
    const em = db.em();
    const [home, demo, deleted] = [await seedHousehold(em), await seedHousehold(em), await seedHousehold(em)];
    await query('update "appuser" set "last_used_on" = ? where "appuser_key" = ?', ['2026-12-20', home.appuser.appuserKey]);
    demo.appuser.accountType = AppuserAccountType.DEMO;
    deleted.appuser.deletedAt = new Date();
    await em.flush();

    // Each with a row loaded before today was recorded, as in two requests at once.
    for (const { appuser } of [home, demo, deleted]) await recordLastUsed(em, appuser, new Date('2026-12-19T10:00:00Z'));

    expect((await recorded(home.appuser))?.day).toBe('2026-12-20');
    expect((await recorded(demo.appuser))?.day).toBeNull();
    expect((await recorded(deleted.appuser))?.day).toBeNull();
  });

  it('never fails the request when it cannot be written', async () => {
    const appuser = { accountType: AppuserAccountType.REGULAR, appuserKey: 1 };
    const em = { getConnection: () => { throw new Error('database unavailable'); } };

    await expect(recordLastUsed(em, appuser)).resolves.toBeUndefined();
  });
});
