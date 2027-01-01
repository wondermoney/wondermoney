import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const enqueue = vi.hoisted(() => ({ send: vi.fn(() => Promise.resolve('job')), sendAfter: vi.fn(() => Promise.resolve('job')) }));

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
// What follows a trade reads the market data provider; the trade itself does not.
vi.mock('@service/portfolio/stock-split-sync.service', async (importOriginal) => ({ ...(await importOriginal<object>()), syncStockSplitsForAsset: vi.fn() }));
vi.mock('@service/portfolio/portfolio-snapshot.service', () => ({ default: { backfillSnapshotsForPortfolio: vi.fn() } }));
vi.mock('@service/portfolio/asset-price.service', async (importOriginal) => {
  const original = (await importOriginal<{ default: object }>()).default;
  return { default: Object.assign(Object.create(original) as object, { ensureRecentAssetPrice: vi.fn() }) };
});

import { TEST_USER_HEADER } from '@app/__tests__/__helpers__/auth-session-double';
import { type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type PortfolioSetup, seedPortfolio } from '@app/__tests__/__helpers__/portfolio-fixtures';
import { KEYED_REQUESTS, type KeyedRequestWorld } from '@app/__tests__/__helpers__/request-key-cases';
import { DI } from '@app/database/di';
import { AUTHED_MOUNTS, routesOf } from '@app/openapi/route-discovery';
import { Portfolio } from '@entity/Portfolio';
import { errorHandler } from '@middleware/error-handler';
import { authedTenant } from '@middleware/stacks';

/*
 * Every route that adds something takes an `Idempotency-Key`, and every one of them is sent here:
 * without a key, again with one, and twice at once. A new POST route fails the first test until it is
 * covered or listed with the reason it is not.
 */

/** POST routes without a request key, by the reason. */
const WITHOUT_A_KEY: Record<string, string[]> = {
  'answers, or is sent, a secret, a token or a link that must not be stored': [
    'POST /v1/account/:accountId/transaction/upload',
    'POST /v1/account/transaction/:transactionId/attachments/upload-url',
    'POST /v1/banking/bank/:bankId/start',
    'POST /v1/banking/simplefin/connections',
    'POST /v1/household/invites',
    'POST /v1/household/invites/:inviteId/resend',
    'POST /v1/user/api-tokens',
    'POST /v1/user/calendar-feed-token',
    'POST /v1/user/enable-banking-credential',
    'POST /v1/user/enable-banking-credential/activate',
    'POST /v1/user/enable-banking-credential/certificate',
    'POST /v1/user/enable-banking-credential/setup-link',
    'POST /v1/user/pairing-codes',
  ],
  'only reads, asks or sends something; the household keeps nothing more': [
    'POST /v1/account/:accountId/transaction/import/preview',
    'POST /v1/account/transaction/ocr',
    'POST /v1/assistant/chat',
    'POST /v1/feedback',
    'POST /v1/portfolio-import-sessions/:importSessionId/column-mapping/suggest',
    'POST /v1/rule/preview',
    'POST /v1/user/me/push-test',
  ],
  'sets a state, so the same request again changes nothing more': [
    'POST /v1/assistant/consent',
    'POST /v1/assistant/disable',
    'POST /v1/banking/existing-account-offers/:offerId',
    'POST /v1/banking/legacy-migration/:connectionId',
    'POST /v1/banking/reconnect-card-questions/:questionId',
    'POST /v1/goals/:goalKey/restore',
    'POST /v1/household/transfer-ownership',
    'POST /v1/recurring/:recurringSeriesId/confirm',
    'POST /v1/recurring/:recurringSeriesId/dismiss',
    'POST /v1/rule/suggestions/dismiss',
    'POST /v1/transaction-import-sessions/:importId/cancel',
    'POST /v1/user/:userId/onboarding/:step/complete',
    'POST /v1/user/me/home-progress/actions',
    'POST /v1/user/me/onboarding/complete',
    'POST /v1/user/me/push-devices',
    'POST /v1/user/me/weekly-reviews/:ref/actions',
  ],
  'starts a job or an import that can run again without adding anything twice': [
    'POST /v1/account/:accountId/recalculate',
    'POST /v1/account/:accountId/transaction/import',
    'POST /v1/manual-assets/:manualAssetId/sync',
    'POST /v1/portfolio-import-sessions/:importSessionId/confirm',
    'POST /v1/portfolio-import-sessions/:importSessionId/parse',
    'POST /v1/portfolio/:portfolioId/import-sessions',
    'POST /v1/portfolio/:portfolioId/snapshot/rebuild',
    'POST /v1/recurring/detect',
    'POST /v1/rule/:ruleId/apply',
    'POST /v1/rule/apply-all',
    'POST /v1/transaction-import-sessions',
    'POST /v1/transaction-import-sessions/:importId/parse',
    'POST /v1/transaction-import-sessions/pdf',
    'POST /v1/user/me/exports',
    'POST /v1/user/me/restores',
    'POST /v1/user/me/restores/:restoreId/validate',
  ],
  'the same request again is refused, or replaces what the first one made': [
    'POST /v1/account/transaction/:transactionId/attachments',
    'POST /v1/account/transaction/:transactionId/match',
    'POST /v1/account/transaction/:transactionId/match/dismiss',
    'POST /v1/account/transaction/:transactionId/reimbursements',
    'POST /v1/assistant/proposals/:proposalId/apply',
    'POST /v1/assistant/proposals/:proposalId/reject',
    'POST /v1/budget/:budgetKey/category',
    'POST /v1/currency/rates',
    'POST /v1/expense-groups/:groupId/shares',
    'POST /v1/goals/:goalKey/accounts',
    'POST /v1/household/invites/:token/accept',
    'POST /v1/installment-plans/:installmentPlanId/installments/:installmentNumber/link',
    'POST /v1/loan/:loanId/repayments/link',
    'POST /v1/manual-assets/:manualAssetId/addresses',
    'POST /v1/manual-assets/:manualAssetId/valuations',
    'POST /v1/rule/import',
    'POST /v1/rule/presets/:code/install',
    'POST /v1/tag',
    'POST /v1/transaction-import-sessions/:importId/commit',
    'POST /v1/user/me/restores/:restoreId/commit',
  ],
};

describe('requests sent with a key', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  let app: express.Express;

  beforeEach(async () => {
    DI.em = db.orm.em;
    vi.clearAllMocks();
    vi.stubEnv('ANALYTICS_OUTBOX_MODE', 'live');
    vi.stubEnv('CRYPTO_BTC_EXPLORER_URL', 'https://explorer.example.test/api');
    app = express();
    app.use((req, _res, next) => {
      req.enqueue = enqueue;
      RequestContext.create(db.orm.em, next);
    });
    app.use(express.json());
    for (const [mount, load] of Object.entries(AUTHED_MOUNTS)) app.use(mount, ...authedTenant(), await load());
    app.use(errorHandler);
  });
  afterEach(() => vi.unstubAllEnvs());

  let shared: PortfolioSetup | undefined;
  beforeEach(() => { shared = undefined; });

  async function newWorld(): Promise<KeyedRequestWorld & { send: (path: string, body: object, key?: string) => Promise<{ body: unknown; status: number; text: string }> }> {
    const em = db.em();
    const household = await seedHousehold(em);
    const portfolio = shared ? await anotherPortfolio(shared, household) : await seedPortfolio(em, household);
    shared ??= portfolio;
    const send = async (path: string, body: object, key?: string) => {
      const pending = request(app).post(path).set(TEST_USER_HEADER, household.appuser.externalUserId);
      const { body: answer, status, text } = await (key ? pending.set('Idempotency-Key', key) : pending).send(body);
      return { body: answer as unknown, status, text };
    };
    return { db, household, portfolio, post: send, send };
  }

  /** A second household's own portfolio, in the reference rows the first one created. */
  async function anotherPortfolio(from: PortfolioSetup, household: Household): Promise<PortfolioSetup> {
    const em = db.em();
    const portfolio = em.create(Portfolio, { currencyKey: household.currency, name: 'Shares', portfolioOwnerAppuserKey: household.appuser, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return { ...from, portfolio };
  }

  /** Every row of every table but the keys themselves, as one hash per table. */
  async function everything(): Promise<Record<string, string>> {
    const em = db.em();
    const tables: { name: string }[] = await em.execute(`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'keyed_request' order by 1`);
    const hashes: Record<string, string> = {};
    for (const { name } of tables) {
      const [row]: { h: string }[] = await em.execute(`select count(*) || ':' || md5(coalesce(string_agg(t::text, '|' order by t::text), '')) as h from "${name}" t`);
      hashes[name] = row?.h ?? '';
    }
    return hashes;
  }

  const rowsIn = async (table: string) => Number((await db.em().execute<{ n: number }[]>(`select count(*)::int as n from "${table}"`))[0]?.n);

  /** An answer with the keys and times that differ between two households blanked out. */
  const shapeOf = (text: string) => text.replace(/("\w*(?:Key|Id|key|id)":)\d+/g, '$1"#"').replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, '"time"');

  it('covers every route that adds something, or says why it does not', async () => {
    const posts: string[] = [];
    const keyed: string[] = [];
    for (const [mount, load] of Object.entries(AUTHED_MOUNTS)) {
      for (const route of routesOf(await load(), mount)) {
        if (route.method !== 'POST') continue;
        const name = `POST ${`${mount}${route.path}`.replace(/\/$/, '')}`;
        posts.push(name);
        if (route.savedOnce) keyed.push(name);
      }
    }
    expect(keyed.sort()).toEqual(Object.keys(KEYED_REQUESTS).sort());
    expect(posts.filter((name) => !keyed.includes(name)).sort()).toEqual(Object.values(WITHOUT_A_KEY).flat().sort());
  });

  describe.each(Object.entries(KEYED_REQUESTS))('%s', (_route, { adds, request: prepare }) => {
    it('answers as it does without a key, and a repeat gets that answer and changes nothing', async () => {
      const plain = await newWorld();
      const unkeyed = await prepare(plain);
      const start = await rowsIn(adds);
      const expected = await plain.send(unkeyed.path, unkeyed.body);
      const addedWithoutKey = await rowsIn(adds) - start;
      expect([200, 201]).toContain(expected.status);

      const world = await newWorld();
      const { body, path } = await prepare(world);
      const before = await rowsIn(adds);
      const first = await world.send(path, body, 'form-opened-once-0001');
      expect({ status: first.status, text: shapeOf(first.text) }).toEqual({ status: expected.status, text: shapeOf(expected.text) });

      const saved = await everything();
      const jobs = enqueue.send.mock.calls.length;
      const again = await world.send(path, body, 'form-opened-once-0001');
      expect({ status: again.status, text: again.text }).toEqual({ status: first.status, text: first.text });
      expect(await everything()).toEqual(saved);
      expect(enqueue.send.mock.calls.length).toBe(jobs);
      // A move between two plans changes rows and adds none.
      expect(addedWithoutKey > 0).toBe(!path.endsWith('/move'));
      expect(await rowsIn(adds)).toBe(before + addedWithoutKey);
    });

    it('adds one thing for two at once', async () => {
      const single = await newWorld();
      const alone = await prepare(single);
      const start = await rowsIn(adds);
      await single.send(alone.path, alone.body);
      const addedByOne = await rowsIn(adds) - start;

      const world = await newWorld();
      const { body, path } = await prepare(world);
      const before = await rowsIn(adds);
      const [one, two] = await Promise.all([world.send(path, body, 'form-opened-once-0002'), world.send(path, body, 'form-opened-once-0002')]);
      expect([200, 201]).toContain(one.status);
      expect({ status: two.status, text: two.text }).toEqual({ status: one.status, text: one.text });
      expect(await rowsIn(adds) - before).toBe(addedByOne);
    });
  });
});
