import { describe, expect, it, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

import { balanceChainBreaks } from '@app/__tests__/__helpers__/balance-chain-breaks';
import { seededLeftToPlan } from '@app/__tests__/__helpers__/left-to-plan';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ReferenceDataSeeder } from '@app/database/seeders/ReferenceDataSeeder';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { AssistantProposal, AssistantProposalStatus } from '@entity/AssistantProposal';
import { Budget } from '@entity/Budget';
import { BudgetTemplateCategory } from '@entity/BudgetTemplateCategory';
import { Currency } from '@entity/Currency';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { Goal } from '@entity/Goal';
import { Portfolio } from '@entity/Portfolio';
import { Transaction } from '@entity/Transaction';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { getBudgetRowSpending } from '@service/budget/spending';
import { type AuthSqlQuery, type AuthSqlStore, createReviewAuthUserPort } from '@service/review-account/review-auth-user';
import { euScreenshotPersona, storeScreenshotPersona } from '@service/store-screenshots/store-screenshot-fixtures';
import { seedStoreScreenshots, StoreScreenshotSeedRefusedError } from '@service/store-screenshots/store-screenshot-seed.service';

/*
 * The store-screenshot seed on a migrated database with the reference data: the demo's refresh,
 * the extras and the better-auth writes all run for real, on PGlite.
 */

const AS_OF = new Date('2026-11-27T18:00:00.000Z');
const PASSWORD = 'store-screenshots-test-password';

const db = useTestDatabase({ schema: 'migrations' });

function pgliteAuthStore(): AuthSqlStore {
  return {
    async transaction(run) {
      const connection = db.em().getConnection();
      const query: AuthSqlQuery = async <R extends object>(sql: string, params: unknown[] = []) => {
        const ordered: unknown[] = [];
        const text = sql.replace(/\$(\d+)/gu, (_match, index: string) => {
          ordered.push(params[Number(index) - 1]);
          return '?';
        });
        return connection.execute<R[]>(text, ordered);
      };
      await connection.execute('begin');
      try {
        const result = await run(query);
        await connection.execute('commit');
        return result;
      } catch (error) {
        await connection.execute('rollback');
        throw error;
      }
    },
  };
}

/** Each budgeted category this month: what the budget counts as spent, and its limit. */
async function budgetUsage(tenantKey: number, ownerKey: number) {
  const em = db.em().fork();
  const budget = await em.findOneOrFail(
    Budget,
    { deletedAt: null, tenantKey: { tenantKey } },
    { filters: false, populate: ['currencyKey'] },
  );
  const rows = await em.find(
    BudgetTemplateCategory,
    { budgetKey: budget, month: AS_OF.getUTCMonth() + 1, year: AS_OF.getUTCFullYear() },
    { populate: ['accounts', 'categoryKey'] },
  );
  const spending = await getBudgetRowSpending({
    accountKeys: [...new Set(rows.flatMap((row) => row.accounts.getItems().map((account) => account.accountKey)))],
    currency: { code: budget.currencyKey.code, currencyKey: budget.currencyKey.currencyKey },
    periodStartDay: budget.periodStartDay,
    templateKeys: rows.map((row) => row.budgetTemplateCategoryKey),
    tenantKey,
    viewerAppuserKey: ownerKey,
  });
  return rows.map((row) => ({
    category: row.categoryKey.name,
    limit: Number(row.amountBudgeted),
    spent: spending.get(row.budgetTemplateCategoryKey)?.spent ?? 0,
  }));
}

async function householdCounts(tenantKey: number) {
  const em = db.em().fork();
  const where = { tenantKey: { tenantKey } };
  return {
    accounts: await em.count(Account, where, { filters: false }),
    goals: await em.count(Goal, where, { filters: false }),
    pendingProposals: await em.count(
      AssistantProposal,
      { ...where, deletedAt: null, status: AssistantProposalStatus.PENDING },
      { filters: false },
    ),
    transactions: await em.count(Transaction, where, { filters: false }),
  };
}

describe('seeding the store-screenshot household', () => {
  // The reference data and the demo's refresh take a while, so one test walks the whole story.
  it(
    'builds a two-person household with budgets just under their limits, names it in the store language, and converges on a rerun',
    async () => {
      await new ReferenceDataSeeder().run(db.em(), {});
      await db.em().flush();
      const auth = createReviewAuthUserPort(pgliteAuthStore());

      const first = await seedStoreScreenshots({ asOfDate: AS_OF, auth, em: db.em(), locale: 'pt-PT', password: PASSWORD });

      const em = db.em().fork();
      expect(await balanceChainBreaks(em, first.tenantKey)).toEqual([]);
      const members = await em.find(AppuserTenant, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false, populate: ['appuserKey'] });
      expect(members.map((member) => [member.appuserKey.emailAddress, member.role]).sort()).toEqual([
        [storeScreenshotPersona.owner.email, HouseholdRole.OWNER],
        [storeScreenshotPersona.partner.email, HouseholdRole.ADMIN],
      ]);
      const owner = members.find((member) => member.role === HouseholdRole.OWNER)?.appuserKey as Appuser;

      // Every budgeted category has spent something this month, and stays under its limit.
      const usage = await budgetUsage(first.tenantKey, owner.appuserKey);
      expect(usage.length).toBeGreaterThan(10);
      const outOfRange = usage.filter((row) => row.spent <= 0 || row.spent >= row.limit || row.spent / row.limit <= 0.5);
      expect(outOfRange).toEqual([]);

      // Its own things are named in Portuguese, and a goal is part way there.
      const goals = await em.find(Goal, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false });
      expect(goals.map((goal) => goal.name).sort()).toEqual(['Fundo de emergência', 'Férias nos Açores']);
      // The budget on the screenshots leaves something to plan, goals included.
      const plan = await seededLeftToPlan(em.fork(), first.tenantKey, AS_OF);
      expect(plan.goals).toBeGreaterThan(0);
      expect(plan.left).toBeGreaterThan(100);
      const counts = await householdCounts(first.tenantKey);
      expect(counts.pendingProposals).toBe(2);

      // Both people sign in with the password given.
      const [authUsers] = await db.em().getConnection().execute<{ n: number }[]>(
        `select count(*)::int as n from better_auth."account" a join better_auth."user" u on u.id = a."userId"
          where a."providerId" = 'credential' and u.email in (?, ?)`,
        [storeScreenshotPersona.owner.email, storeScreenshotPersona.partner.email],
      );
      expect(authUsers?.n).toBe(2);

      // A rerun in English renames, and adds nothing.
      const second = await seedStoreScreenshots({ asOfDate: AS_OF, auth, em: db.em(), locale: 'en', password: PASSWORD });
      expect(second.tenantKey).toBe(first.tenantKey);
      expect(await householdCounts(first.tenantKey)).toEqual(counts);
      expect(await balanceChainBreaks(db.em(), first.tenantKey)).toEqual([]);
      const renamed = await db.em().fork().find(Goal, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false });
      expect(renamed.map((goal) => goal.name).sort()).toEqual(['Emergency fund', 'Holiday in the Azores']);
    },
    240_000,
  );

  it('leaves an address that belongs to someone else alone', async () => {
    await new ReferenceDataSeeder().run(db.em(), {});
    await db.em().flush();
    const em = db.em();
    const currency = await em.findOneOrFail(Currency, { code: 'EUR' });
    em.create(
      Appuser,
      { currencyKey: currency, emailAddress: storeScreenshotPersona.owner.email, externalUserId: 'someone-else', firstName: 'Someone', recordActive: true },
      { partial: true },
    );
    await em.flush();

    await expect(
      seedStoreScreenshots({ asOfDate: AS_OF, auth: createReviewAuthUserPort(pgliteAuthStore()), em: db.em(), locale: 'en', password: PASSWORD }),
    ).rejects.toBeInstanceOf(StoreScreenshotSeedRefusedError);
  }, 120_000);

  it(
    'builds a pan-European multi-currency household (EUR, GBP, CHF, USD) named in German, and converges on a rerun in English',
    async () => {
      await new ReferenceDataSeeder().run(db.em(), {});
      await db.em().flush();
      const auth = createReviewAuthUserPort(pgliteAuthStore());

      const first = await seedStoreScreenshots({
        asOfDate: AS_OF,
        auth,
        em: db.em(),
        locale: 'de',
        password: PASSWORD,
        profile: 'eu',
      });

      const em = db.em().fork();
      expect(await balanceChainBreaks(em, first.tenantKey)).toEqual([]);

      const members = await em.find(AppuserTenant, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false, populate: ['appuserKey'] });
      expect(members.map((member) => [member.appuserKey.emailAddress, member.role]).sort()).toEqual([
        [euScreenshotPersona.owner.email, HouseholdRole.OWNER],
        [euScreenshotPersona.partner.email, HouseholdRole.ADMIN],
      ]);
      const owner = members.find((member) => member.role === HouseholdRole.OWNER)?.appuserKey as Appuser;

      const accounts = await em.find(Account, { deletedAt: null, tenantKey: { tenantKey: first.tenantKey } }, { filters: false, populate: ['currencyKey'] });
      expect([...new Set(accounts.map((account) => account.currencyKey.code))].sort()).toEqual(['CHF', 'EUR', 'GBP', 'USD']);
      expect(accounts.map((account) => account.accountName)).toEqual(
        expect.arrayContaining(['Girokonto', 'Sparkonto', 'Revolut USD', 'Wise GBP', 'UBS CHF', 'Konto von Lukas']),
      );

      const connections = await em.find(EnableBankingConnection, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false });
      // Swiss banks can't be connected, so UBS is not among them.
      expect(connections.map((connection) => connection.aspspName).sort()).toEqual(['N26', 'Revolut', 'bunq']);

      const portfolios = await em.find(Portfolio, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false });
      expect(portfolios.map((portfolio) => portfolio.name).sort()).toEqual([
        'Kurzfristige Rücklagen',
        'Langfristige Anlagen',
        'US-Aktien',
      ]);

      const merchants = await em.find(TransactionMerchant, { tenantKey: { tenantKey: first.tenantKey } }, { filters: false });
      const merchantNames = merchants.map((merchant) => merchant.name);
      expect(merchantNames).toContain('Stadt-Apotheke');
      expect(merchantNames).not.toContain('Continente');
      expect(merchantNames).not.toContain('EDP Comercial');
      expect(merchantNames).not.toContain('MEO');

      const usage = await budgetUsage(first.tenantKey, owner.appuserKey);
      expect(usage.length).toBeGreaterThan(10);
      expect(usage.filter((row) => row.spent <= 0 || row.spent >= row.limit || row.spent / row.limit <= 0.5)).toEqual([]);

      // The budget on the screenshots leaves something to plan, goals included.
      const plan = await seededLeftToPlan(em.fork(), first.tenantKey, AS_OF);
      expect(plan.goals).toBeGreaterThan(0);
      expect(plan.left).toBeGreaterThan(100);
      const counts = await householdCounts(first.tenantKey);
      expect(counts.pendingProposals).toBe(2);

      // Rerun converges without adding rows or breaking balance chains.
      const second = await seedStoreScreenshots({
        asOfDate: AS_OF,
        auth,
        em: db.em(),
        locale: 'en',
        password: PASSWORD,
        profile: 'eu',
      });
      expect(second.tenantKey).toBe(first.tenantKey);
      expect(await householdCounts(first.tenantKey)).toEqual(counts);
      expect(await balanceChainBreaks(db.em(), first.tenantKey)).toEqual([]);
    },
    240_000,
  );
});
