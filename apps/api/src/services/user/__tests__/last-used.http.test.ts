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
import { EmailGlobalOptOutService } from '@service/email/email-global-opt-out.service';
import { EmailNotificationPreferenceService } from '@service/email/email-notification-preference.service';
import { EmailCategory } from '@service/email/email-preferences';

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

  // Each test on days of its own: the server remembers for a day whose tips are off, and the test
  // database gives every test's first person the same key.
  let days = 0;
  beforeEach(() => {
    days += 2;
    vi.useFakeTimers({ now: new Date(Date.now() + days * 24 * 60 * 60 * 1000), toFake: ['Date'] });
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

  describe('for someone who turned off tips to get started, or every optional email', () => {
    const settings = () => new EmailNotificationPreferenceService(db.em());
    const follow = (appuserKey: number, category: 'all' | EmailCategory) => {
      const links = new EmailGlobalOptOutService({ em: db.em(), secret: 'a-secure-test-secret-that-is-longer-than-32-characters' });
      return links.applyOptOut(links.generateCategoryToken(appuserKey, category));
    };
    const EMAILED = new Date('2026-12-01T14:30:00Z');
    const ways: [string, (appuserKey: number) => Promise<unknown>, (appuserKey: number) => Promise<unknown>][] = [
      ['the tips switch in settings', (key) => settings().patchForAppuser(key, { growthEmailsEnabled: false }), (key) => settings().patchForAppuser(key, { growthEmailsEnabled: true })],
      ['the switch for every email in settings', (key) => settings().patchForAppuser(key, { marketingOptOut: true }), (key) => settings().patchForAppuser(key, { marketingOptOut: false })],
      ['the unsubscribe link of a tip', (key) => follow(key, EmailCategory.GROWTH), (key) => settings().patchForAppuser(key, { growthEmailsEnabled: true })],
      ['the link that stops every email', (key) => follow(key, 'all'), (key) => settings().patchForAppuser(key, { marketingOptOut: false })],
    ];

    it.each(ways)('%s forgets the day, records none, and starts from empty once on again', async (_way, turnOff, turnOn) => {
      const { appuser } = await seedHousehold(db.em());
      await http.as(appuser).get('/v1/account');
      expect((await recorded(appuser))?.day).toBe(today());
      await query('update "appuser" set "quiet_email_at" = ? where "appuser_key" = ?', [EMAILED, appuser.appuserKey]);

      await turnOff(appuser.appuserKey);
      expect((await recorded(appuser))?.day).toBeNull();
      await http.as(appuser).get('/v1/account');
      expect((await recorded(appuser))?.day).toBeNull();

      await turnOn(appuser.appuserKey);
      expect((await recorded(appuser))?.day).toBeNull();
      vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
      await http.as(appuser).get('/v1/account');
      expect((await recorded(appuser))?.day).toBe(today());
      // Kept, so that turning the emails off and on cannot bring a second one within six months.
      const kept = await db.em().getConnection().execute('select 1 from "appuser" where "appuser_key" = ? and "quiet_email_at" = ?', [appuser.appuserKey, EMAILED]);
      expect(kept).toHaveLength(1);
    });

    it('turning off another kind of email changes nothing', async () => {
      const { appuser } = await seedHousehold(db.em());
      await http.as(appuser).get('/v1/account');

      await settings().patchForAppuser(appuser.appuserKey, { weeklyInsightsEnabled: false });
      await follow(appuser.appuserKey, EmailCategory.BUDGET_ALERTS);

      expect((await recorded(appuser))?.day).toBe(today());
    });

    it('asks the database at most once a day', async () => {
      const [tips, all] = [await seedHousehold(db.em()), await seedHousehold(db.em())];
      await settings().patchForAppuser(tips.appuser.appuserKey, { growthEmailsEnabled: false });
      const execute = vi.fn((sql: string, params: unknown[], method: 'get') => db.em().getConnection().execute(sql, params, method));
      const em = { getConnection: () => ({ execute }) } as unknown as Parameters<typeof recordLastUsed>[0];
      const row = { accountType: AppuserAccountType.REGULAR, appuserKey: tips.appuser.appuserKey };
      const [first, next] = [new Date('2027-01-10T09:00:00Z'), new Date('2027-01-11T09:00:00Z')];

      for (const now of [first, first, first]) await recordLastUsed(em, row, now);
      expect(execute).toHaveBeenCalledTimes(1);
      await recordLastUsed(em, row, next);
      expect(execute).toHaveBeenCalledTimes(2);
      // The loaded account already says every email is off.
      await recordLastUsed(em, { ...row, appuserKey: all.appuser.appuserKey, marketingOptOut: first }, next);
      expect(execute).toHaveBeenCalledTimes(2);
    });
  });

  it('never fails the request when it cannot be written', async () => {
    const appuser = { accountType: AppuserAccountType.REGULAR, appuserKey: 1 };
    const em = { getConnection: () => { throw new Error('database unavailable'); } };

    await expect(recordLastUsed(em, appuser)).resolves.toBeUndefined();
  });
});
