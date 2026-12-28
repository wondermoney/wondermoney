import type { EntityManager } from '@mikro-orm/postgresql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addAccount, addPartner, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { demoPersona } from '@app/database/seeders/demo/demo-fixtures';
import institutions from '@app/database/seeders/financial_institutions.json' with { type: 'json' };
import { ReferenceDataSeeder } from '@app/database/seeders/ReferenceDataSeeder';
import { discoverAuthedRoutes, routesOf } from '@app/openapi/route-discovery';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { ManualAsset } from '@entity/ManualAsset';
import { ManualAssetValuation } from '@entity/ManualAssetValuation';
import { Portfolio } from '@entity/Portfolio';
import { Tenant } from '@entity/Tenant';
import { exampleHouseholdReader } from '@middleware/stacks';
import accountRoutes from '@route/account';
import budgetRoutes from '@route/budget';
import exampleRoutes from '@route/example';
import netWorthRoutes from '@route/net-worth';
import portfolioRoutes from '@route/portfolio';
import reportsRoutes from '@route/reports';
import { createApiToken } from '@service/api-token/api-token.service';
import { seedDemoHousehold } from '@service/demo-data/demo-household-seed.service';
import { findExampleHousehold } from '@service/demo-data/example-household.service';
import { ManualAssetKind } from '@service/manual-asset/manual-asset-types';
import { getRef } from '@utils/em-helpers';
import { ERROR_CODE } from '@utils/errors';

/*
 * Example data (`/v1/example`) through its real middleware stack, beside the normal routes of the
 * same people: someone with no account yet reads the demo household as themselves, can change
 * nothing in it, can reach nothing else of it, and never sees one household in the other's answer.
 */

/** The paths under `/v1/example` that answer at all. */
const EXAMPLE_READS = routesOf(exampleRoutes, '').map(({ path }) => path);

/** Words only the person's own household has, and words only the example has. */
const OWN = ['Own flat by the river', 'Own pension pot'];
const EXAMPLE = [demoPersona.householdName, 'Family home', 'Continente', 'Long-term investments', 'Household budget', 'Apple Inc.'];

describe('example data for a person without an account', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const example = tenantHttp('/v1/example', exampleRoutes, { stack: exampleHouseholdReader() });
  const own = [
    ['/v1/account/transaction', tenantHttp('/v1/account', accountRoutes)],
    ['/v1/budget/full', tenantHttp('/v1/budget', budgetRoutes)],
    ['/v1/net-worth', tenantHttp('/v1/net-worth', netWorthRoutes)],
    ['/v1/portfolio/dashboard', tenantHttp('/v1/portfolio', portfolioRoutes)],
    ['/v1/portfolio/holdings', tenantHttp('/v1/portfolio', portfolioRoutes)],
    ['/v1/reports/net-worth-history', tenantHttp('/v1/reports', reportsRoutes)],
  ] as const;

  let household: Household;
  let people: Record<'member' | 'owner' | 'viewer', Appuser>;

  beforeEach(async () => {
    vi.stubEnv('DEMO_SIGN_IN_ENABLED', 'true');
    await new ReferenceDataSeeder().run(db.em(), {});
    await seedDemoHousehold({ auth: { ensureUser: () => Promise.resolve({ created: true, id: 'demo-login' }) }, em: db.em() });

    const em = db.em();
    household = await seedHousehold(em);
    // Data of their own, but no account: what a household looks like while the example is offered.
    household.account.deletedAt = new Date();
    const flat = em.create(ManualAsset, { currencyKey: household.currency, isPrivate: false, kind: ManualAssetKind.PROPERTY, name: OWN[0], ownerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    em.create(ManualAssetValuation, { manualAssetKey: flat, tenantKey: household.tenant, valuationDate: new Date('2026-01-01'), value: 123_456 }, { partial: true });
    em.create(Portfolio, { currencyKey: household.currency, name: OWN[1], portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    people = {
      member: await addPartner(em, household, { role: HouseholdRole.MEMBER }),
      owner: household.appuser,
      viewer: await addPartner(em, household, { role: HouseholdRole.VIEWER }),
    };
  }, 120_000);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows the example and only the example, to an owner, a member and a viewer, and their own account stays theirs', async () => {
    const bankNames = realBankNames();
    for (const [role, person] of Object.entries(people)) {
      const answers = await Promise.all(EXAMPLE_READS.map(async (path) => {
        const response = await example.as(person).get(`/v1/example${path === '/' ? '' : path}`);
        expect(response.status, `${role} ${path}`).toBe(200);
        expect(response.headers['cache-control']).toBe('private, no-store');
        return response.text;
      }));
      const shown = answers.join('\n');
      for (const word of EXAMPLE) expect(shown).toContain(word);
      for (const word of OWN) expect(shown).not.toContain(word);
      expect(shown).not.toContain(household.appuser.emailAddress);
      // Nobody can mistake a balance here for the one at their own bank.
      expect(bankNames.filter((name) => name.test(shown)).map(String)).toEqual([]);
      expect(shown).not.toMatch(/cdn-logos\.gocardless/);
      expect(shown).toContain('Example Bank Current Account');

      const mine = (await Promise.all(own.map(async ([path, http]) => {
        const response = await http.as(person).get(path);
        expect(response.status, `${role} ${path}`).toBe(200);
        return response.text;
      }))).join('\n');
      for (const word of OWN) expect(mine).toContain(word);
      for (const word of [...EXAMPLE, 'Example Bank']) expect(mine).not.toContain(word);
    }
  }, 120_000);

  it('refuses every write and every route outside its list, for each role, and changes no row', async () => {
    expect(EXAMPLE_READS).toEqual(['/', '/account/transaction', '/budget/full', '/net-worth', '/portfolio/dashboard', '/portfolio/holdings', '/reports/net-worth-history']);
    const listed = new Set(EXAMPLE_READS.map((path) => `GET ${path}`));
    const routes = (await discoverAuthedRoutes()).map(({ method, mount, path }) => ({ method, path: `${mount.slice('/v1'.length)}${path === '/' ? '' : path}` }));
    // Every route of the API asked for under the example, and every listed one with a method that writes.
    const attempts = [
      ...routes.filter(({ method, path }) => !listed.has(`${method} ${path}`)),
      ...EXAMPLE_READS.flatMap((path) => ['DELETE', 'PATCH', 'POST', 'PUT'].map((method) => ({ method, path }))),
    ];
    expect(attempts.length).toBeGreaterThan(300);
    const before = await rowCounts(db.em());

    const letThrough: string[] = [];
    for (const [role, person] of Object.entries(people)) {
      for (const { method, path } of attempts) {
        const verb = method.toLowerCase() as 'delete' | 'get' | 'patch' | 'post' | 'put';
        const response = await example.as(person)[verb](`/v1/example${path.replaceAll(/[:*{][^/]*/g, '1')}`);
        if (response.status !== 403 || response.body.code !== ERROR_CODE.EXAMPLE_READ_ONLY) letThrough.push(`${role} ${method} ${path} ${response.status}`);
      }
    }

    expect(letThrough).toEqual([]);
    expect(await rowCounts(db.em())).toEqual(before);
  }, 300_000);

  it('changes no row in a new year that the demo budget has not started: its budget is left out until it has', async () => {
    // The demo as it is on 1 January before its daily refresh: a plan for last December, no more.
    const em = db.em();
    const now = new Date();
    const rows = await em.find(BudgetTemplateCategory, {}, { populate: ['accounts'] });
    const plan = rows.filter((row) => row.year === now.getFullYear() && row.month === now.getMonth() + 1);
    expect(plan.length).toBeGreaterThan(0);
    const demoBudgetKey = plan[0]!.budgetKey.budgetKey;
    for (const row of rows) if (!plan.includes(row)) em.remove(row);
    await em.flush();
    for (const row of plan) Object.assign(row, { month: 12, year: now.getFullYear() - 1 });
    await em.flush();
    const planned = () => db.em().count(BudgetTemplateCategory, { budgetKey: { budgetKey: demoBudgetKey } });
    const before = await rowCounts(db.em());

    const answers: Record<string, unknown> = {};
    for (const path of EXAMPLE_READS) {
      const response = await example.as(people.owner).get(`/v1/example${path === '/' ? '' : path}`);
      expect(response.status, `GET ${path}`).toBe(200);
      answers[path] = response.body;
    }
    expect(answers['/budget/full']).toEqual({ budgets: [] });
    expect(await rowCounts(db.em())).toEqual(before);

    // The normal route starts the year from that December, so there was something to write.
    const demo = await db.em().findOneOrFail(Appuser, { emailAddress: demoPersona.email });
    const response = await tenantHttp('/v1/budget', budgetRoutes).as(demo).get('/v1/budget/full');
    expect(response.body.budgets).toHaveLength(1);
    expect(await planned()).toBe(plan.length * 13);
  }, 120_000);

  it('is there only for a person without an account, on a server with a demo, and never for a token', async () => {
    const { token } = await createApiToken({ appuser: people.owner, expiresInDays: 30, name: 'Script', scopes: ['read', 'write'], tenant: household.tenant }, db.em());
    expect((await example.asToken(token).get('/v1/example/net-worth')).status).toBe(403);
    expect((await example.as(Object.assign(new Appuser(), { externalUserId: 'nobody' })).get('/v1/example')).status).toBe(404);

    // Looking around is not being active: neither the person nor the demo is marked as here today.
    const lastUsed = async () => (await db.em().find(Appuser, {}, { orderBy: { appuserKey: 'asc' } })).map((user) => user.lastUsedOn ?? null);
    const before = await lastUsed();
    expect((await example.as(people.owner).get('/v1/example')).body).toEqual({ household: { name: demoPersona.householdName } });
    expect(await lastUsed()).toEqual(before);

    // The first account of the household closes it to everyone who can see that account, at once.
    const em = db.em();
    const account = await addAccount(em, household, { isPrivate: true, owner: people.member });
    const statuses = async () => Promise.all([people.owner, people.member].map(async (person) => (await example.as(person).get('/v1/example/net-worth')).status));
    expect(await statuses()).toEqual([200, 404]);
    account.isPrivate = false;
    await em.flush();
    const gone = await example.as(people.owner).get('/v1/example/net-worth');
    expect([gone.status, gone.body.code]).toEqual([404, ERROR_CODE.EXAMPLE_UNAVAILABLE]);
    await em.remove(account).flush();
    expect(await statuses()).toEqual([200, 200]);

    vi.stubEnv('DEMO_SIGN_IN_ENABLED', '');
    expect(await statuses()).toEqual([404, 404]);
    expect(await findExampleHousehold(db.em())).toBeNull();
    vi.stubEnv('DEMO_SIGN_IN_ENABLED', 'true');
    expect(await findExampleHousehold(db.em())).not.toBeNull();

    // A real person in the demo household would have their data shown, so nobody is let in.
    const demoTenant = (await db.em().findOneOrFail(AppuserTenant, { appuserKey: { emailAddress: demoPersona.email } }, { populate: ['tenantKey'] })).tenantKey;
    const joining = db.em();
    joining.create(AppuserTenant, { appuserKey: getRef(joining, Appuser, people.viewer.appuserKey), recordActive: true, role: HouseholdRole.MEMBER, tenantKey: getRef(joining, Tenant, demoTenant.tenantKey) }, { partial: true });
    await joining.flush();
    expect(await statuses()).toEqual([404, 404]);
  }, 120_000);
});

/**
 * The institutions people can link, as whole words. Names that are an ordinary word or two of the
 * example too (a bank called "Emergency") would match by chance, so only ones of six letters or
 * more count.
 */
function realBankNames(): RegExp[] {
  return [...new Set([...institutions.map(({ name }) => name), 'ActivoBank', 'PayPal'])]
    .filter((name) => name.length >= 6)
    .map((name) => new RegExp(`(?<![\\p{L}])${name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}(?![\\p{L}])`, 'iu'));
}

/** How many rows each table holds, so a write that slipped through shows. */
async function rowCounts(em: EntityManager): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const meta of em.getMetadata().getAll().values()) {
    if (meta.embeddable || meta.virtual || meta.view || !meta.tableName) continue;
    counts[meta.tableName] = await em.count(meta.class, {}, { filters: false });
  }
  return counts;
}
