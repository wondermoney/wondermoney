import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => ({
  ...(await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession(),
  betterAuthUserExists: vi.fn().mockResolvedValue(true),
  getPrimaryAuthProvider: vi.fn().mockResolvedValue('credential'),
  sendReconnectVerificationEmail: vi.fn().mockResolvedValue(undefined),
}));

import { TEST_USER_HEADER } from '@app/__tests__/__helpers__/auth-session-double';
import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { demoPersona } from '@app/database/seeders/demo/demo-fixtures';
import { ReferenceDataSeeder } from '@app/database/seeders/ReferenceDataSeeder';
import { AUTHED_MOUNTS } from '@app/openapi/route-discovery';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { ExchangeRate } from '@entity/ExchangeRate';
import { Portfolio, PortfolioAccountBalanceMode } from '@entity/Portfolio';
import { Tenant } from '@entity/Tenant';
import { TenantStatus } from '@entity/TenantStatus';
import { optionalAuth } from '@middleware/auth';
import { errorHandler } from '@middleware/error-handler';
import { authedTenant } from '@middleware/stacks';
import { getUserOptional } from '@middleware/user';
import authRoutes from '@route/auth';
import instanceRoutes from '@route/instance';
import { type DemoAuthUserPort, seedDemoHousehold } from '@service/demo-data/demo-household-seed.service';
import { seedReviewAccount } from '@service/review-account/review-account-seed.service';
import type { ReviewAuthUser, ReviewAuthUserPort } from '@service/review-account/review-auth-user';

/*
 * HTTP contract suite for the mobile sign-in and home-screen read surface.
 *
 * Each schema below mirrors the mobile client's Zod response contract (`apps/mobile/src/features/`)
 * without importing across apps, and runs against the real test database and Express routers
 * for seeded review, demo, fresh, and cross-currency households.
 */

const currencyCode = z.string().regex(/^[A-Z]{3}$/);
const finite = z.number();
const positiveId = z.number().int().positive();
const isoDatetime = z.iso.datetime();
const isoDateOrDatetime = z.union([z.iso.date(), z.iso.datetime()]);

const serviceAnalyticsSchema = z.object({
  available: z.boolean(),
  crashReportsEnabled: z.boolean().optional(),
  distinctId: z.string().nullable().optional(),
  enabled: z.boolean(),
});

const profileResponseSchema = z.object({
  profile: z.object({
    bankSyncCredentials: z.enum(['instance', 'user']).optional(),
    demo: z.boolean().optional(),
    emailAddress: z.email().max(320),
    firstName: z.string().max(255).nullable(),
    lastName: z.string().max(255).nullable(),
    mfaEnabled: z.boolean(),
  }),
});

const preferencesSchema = z.object({
  aiHidden: z.boolean(),
  dashboardLayout: z.array(z.object({ hidden: z.boolean(), id: z.string().min(1) })),
  previewFeatures: z.boolean(),
});

const onboardingResponseSchema = z.object({
  onboarding: z.object({
    completed: z.boolean(),
    completedVersion: z.number().int().min(0).nullable(),
    required: z.boolean(),
    skippable: z.boolean(),
    steps: z.array(z.object({ done: z.boolean(), key: z.string().min(1).max(64) })),
    supportedActions: z.array(z.enum(['connect_bank', 'create_manual_account', 'skip'])),
    version: z.number().int().min(0),
  }),
});

const pushPreferencesSchema = z.object({
  bankSyncAlerts: z.boolean(),
  budgetAlerts: z.boolean(),
  creditCardDueReminders: z.boolean(),
});

const bankAlertsResponseSchema = z.object({
  alerts: z.array(z.object({
    bankId: z.string().nullable().optional(),
    daysUntilExpiry: z.number().int().nonnegative().nullable().optional(),
    expiresAt: z.string().nullable().optional(),
    failingSince: z.string().nullable().optional(),
    id: z.string().min(1),
    institutionName: z.string().nullable().optional(),
    kind: z.enum(['access_ended', 'consent_expiring', 'consent_revoked', 'sync_failing']),
  })),
});

const householdResponseSchema = z.object({
  maxMembers: positiveId.optional(),
  members: z.array(z.object({
    appuserKey: positiveId,
    emailAddress: z.email(),
    firstName: z.string().nullable().optional(),
    lastName: z.string().nullable().optional(),
    role: z.enum(['owner', 'admin', 'member', 'viewer']),
  })),
  pendingInvite: z.object({
    email: z.email(),
    expiresAt: isoDatetime,
    householdInviteKey: positiveId,
  }).nullable().optional(),
  pendingInvites: z.array(z.object({
    email: z.email(),
    expiresAt: isoDatetime,
    householdInviteKey: positiveId,
    role: z.enum(['owner', 'admin', 'member', 'viewer']).optional(),
  })).optional(),
  viewerAppuserKey: positiveId.optional(),
});

const accountsResponseSchema = z.object({
  accounts: z.array(z.object({
    accountFinancialInstitutionKey: z.object({
      displayName: z.string().max(255).nullable(),
      logoUrl: z.string().nullable(),
    }).nullable(),
    accountKey: positiveId,
    accountName: z.string().max(255).nullable(),
    accountOwnerAppuserKey: z.object({ currencyKey: z.object({ code: currencyCode }) }),
    appuserCurrencyBalance: finite.nullable(),
    balance: finite.nullable(),
    currencyKey: z.object({ code: currencyCode }),
    isOwnedByViewer: z.boolean(),
    isPrivate: z.boolean(),
    refreshedAt: isoDatetime.nullable(),
    source: z.enum(['manual', 'open_banking']),
  })),
});

const transactionCategorySchema = z.object({
  bgColor: z.string().optional(),
  categoryKey: positiveId,
  countsAsSpending: z.boolean().optional(),
  icon: z.string().nullable().optional(),
  isSystemCategory: z.boolean(),
  name: z.string().min(1).max(255),
  textColor: z.string().optional(),
});

const transactionsResponseSchema = z.object({
  hasMore: z.boolean().optional(),
  total: z.number().int().nonnegative().nullable().optional(),
  transactions: z.array(z.object({
    accountKey: z.object({
      accountFinancialInstitutionKey: z.object({ logoUrl: z.string().nullable().optional() }).nullable().optional(),
      accountKey: positiveId,
      accountName: z.string().max(255).nullish(),
      currencyKey: z.object({ code: currencyCode }),
    }),
    appuserCurrencyBalance: finite.nullish(),
    appuserCurrencyKey: z.object({ code: currencyCode }).nullish(),
    appuserSettlementAmount: finite.nullish(),
    appuserTransactionCategories: z.array(transactionCategorySchema),
    balance: finite.nullish(),
    description: z.string().max(500).nullable().optional(),
    descriptionDirty: z.string().max(1000).nullable().optional(),
    recurringSeries: z.object({
      amountType: z.enum(['fixed', 'variable']),
      displayName: z.string().min(1).max(255),
      recurringSeriesKey: positiveId,
      status: z.enum(['candidate', 'confirmed', 'dismissed', 'ended', 'paused']),
      type: z.enum(['subscription', 'bill']),
    }).nullable(),
    reviewed: z.boolean(),
    settlementAmount: finite.nullish(),
    settlementCurrencyKey: z.object({ code: currencyCode }).nullish(),
    transactionDate: isoDatetime,
    transactionKey: z.number().int().refine((value) => value !== 0),
  })),
});

const reviewSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  currency: currencyCode,
  totalAbs: finite,
});

const cashflowResponseSchema = z.object({
  cashflow: z.array(z.object({
    amount: finite,
    date: isoDatetime,
    expenses: finite.nullish(),
    income: finite.nullish(),
    savingsRate: finite.nullish(),
  })),
});

const categorySpendingShape = {
  amount: finite,
  bgColor: z.string().max(100).nullish(),
  categoryKey: z.union([z.literal(-1), positiveId]),
  currency: currencyCode.nullish(),
  icon: z.string().max(255).nullish(),
  isSystemCategory: z.boolean(),
  name: z.string().min(1).max(255),
  numTransactions: z.number().int().nonnegative(),
  textColor: z.string().max(100).nullish(),
};

const categorySpendingResponseSchema = z.object({
  categorySpending: z.array(z.object({
    ...categorySpendingShape,
    childCategories: z.array(z.object(categorySpendingShape)),
  })),
  completeness: z.object({
    currencyCode: z.string(),
    isComplete: z.boolean().optional(),
    unconvertedCurrencies: z.array(z.string()).optional(),
    unconvertedTransactions: z.number().int().nonnegative().optional(),
  }).optional(),
});

const insightsResponseSchema = z.object({
  insights: z.array(z.discriminatedUnion('type', [
    z.object({
      facts: z.object({
        baselineAmount: z.string(),
        categoryKey: z.number().int(),
        categoryKeys: z.array(z.number().int()),
        categoryName: z.string(),
        currency: z.string(),
        currentAmount: z.string(),
        daysElapsed: z.number().int().nonnegative(),
        deviationPercent: z.string(),
        direction: z.enum(['above', 'below']),
        fromDate: z.string(),
        toDate: z.string(),
      }),
      id: z.string().min(1),
      period: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
      severity: z.enum(['critical', 'info', 'warning']),
      type: z.literal('spending_vs_normal'),
    }),
    z.object({
      facts: z.object({
        amountBudgeted: z.string(),
        amountSpent: z.string(),
        budgetKey: positiveId,
        budgetName: z.string(),
        budgetTemplateCategoryKey: positiveId,
        categoryKey: z.number().int(),
        categoryName: z.string(),
        currencyCode: z.string(),
        daysElapsed: z.number().int().nonnegative(),
        daysInMonth: positiveId,
        elapsedPercent: z.string(),
        overBy: z.string(),
        parentCategoryName: z.string().nullable(),
        projectedAmount: z.string(),
      }),
      id: z.string().min(1),
      period: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
      severity: z.enum(['critical', 'info', 'warning']),
      type: z.literal('budget_pace'),
    }),
  ])),
});

const portfolioAccountLinkSchema = z.object({
  accountKey: positiveId,
  accountName: z.string().nullable().optional(),
  mode: z.enum(['cash_only', 'includes_holdings']),
}).nullable();

const portfoliosResponseSchema = z.object({
  portfolios: z.array(z.object({
    accountLink: portfolioAccountLinkSchema,
    appuserCurrencyCode: currencyCode,
    balance: finite,
    broker: z.object({ displayName: z.string(), name: z.string() }).nullable().optional(),
    currencyKey: z.object({ code: currencyCode }),
    description: z.string().nullable().optional(),
    name: z.string(),
    portfolioKey: positiveId,
  })),
});

const portfolioSettingsResponseSchema = z.object({
  portfolio: z.object({
    accountLink: portfolioAccountLinkSchema,
    benchmarkSymbol: z.string().nullable().optional(),
    currencyKey: z.object({ code: currencyCode }),
    description: z.string().nullable().optional(),
    excluded: z.boolean().optional(),
    name: z.string(),
    portfolioKey: positiveId,
    targetAllocation: z.record(z.string(), finite).nullable().optional(),
  }),
});

const netWorthResponseSchema = z.object({
  assets: z.object({ accounts: finite, manualAssets: finite.optional(), portfolios: finite }),
  currencyCode,
  liabilities: z.object({ loans: finite }),
  rows: z.array(z.object({
    balance: finite,
    countedInAccountId: positiveId.optional(),
    id: positiveId.optional(),
    name: z.string().min(1).max(255),
    sharePercent: finite.min(0).max(100).optional(),
    type: z.enum(['accounts', 'portfolios', 'manualAssets', 'loans']),
  })),
  suggestPortfolioLink: z.boolean().optional(),
  totalNetWorth: finite,
  unconvertedCurrencies: z.array(currencyCode).optional(),
  unsupportedCurrencies: z.object({
    accounts: z.number().int().nonnegative().optional(),
    loans: z.number().int().nonnegative(),
    manualAssets: z.number().int().nonnegative().optional(),
    portfolios: z.number().int().nonnegative(),
  }),
});

const netWorthHistoryResponseSchema = z.object({
  currencyCode,
  granularity: z.literal('monthly'),
  points: z.array(z.object({
    accountsTotal: finite.nullable(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    isComplete: z.boolean(),
    loansTotal: finite.nullable(),
    manualAssetsTotal: finite.nullable().optional(),
    portfoliosTotal: finite.nullable(),
    totalNetWorth: finite.nullable(),
  })),
  readiness: z.enum(['empty', 'insufficient_history', 'ready']),
});

const budgetCategoryRowBase = {
  category_adjustment: finite.optional(),
  category_amount: finite,
  category_available: finite.optional(),
  category_bg_color: z.string().nullable(),
  category_budgeted_amount: finite,
  category_icon: z.string().nullable(),
  category_is_system_category: z.boolean(),
  category_key: positiveId,
  category_rolled_over: finite.optional(),
  category_rollover_enabled: z.boolean().optional(),
  category_rollover_incomplete: z.boolean().optional(),
  category_text_color: z.string().nullable(),
  parent_category_name: z.string(),
};

const budgetRecurrence = z.enum(['MONTHLY_14', 'MONTHLY', 'QUARTERLY', 'BI_ANNUALLY', 'ANNUALLY']);

const budgetSchema = z.object({
  accounts: z.array(z.object({ accountKey: positiveId, accountName: z.string().nullable() })),
  budgetKey: positiveId,
  categories: z.array(z.union([
    z.object({ ...budgetCategoryRowBase, category_recurrency: z.null(), child_category_name: z.null() }),
    z.object({ ...budgetCategoryRowBase, category_recurrency: budgetRecurrence.nullable(), child_category_name: z.string() }),
  ])),
  currencyCode,
  description: z.string().nullable().optional(),
  incomes: z.array(z.object({ amount: finite, name: z.string(), recurrency: budgetRecurrence })),
  month: z.number().int().min(1).max(12),
  name: z.string(),
  period: z.object({ firstDay: z.iso.date(), lastDay: z.iso.date() }).optional(),
  periodStartDay: z.number().int().min(1).max(28).optional(),
  rolloverCarriesOverspend: z.boolean().optional(),
  visibility: z.enum(['household', 'personal']).optional(),
  year: z.number().int().min(2000).max(2200),
});

const budgetsResponseSchema = z.object({ budgets: z.array(budgetSchema) });
const budgetMonthResponseSchema = z.object({
  budget: budgetSchema,
  hasNextMonth: z.boolean(),
  hasPreviousMonth: z.boolean(),
  rolloverComplete: z.boolean().optional(),
});

const loansResponseSchema = z.object({
  loans: z.array(z.object({
    annualInterestRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
    currency: z.object({ code: currencyCode, currencyKey: positiveId }),
    includeInNetWorth: z.boolean(),
    loanKey: positiveId,
    maturityDate: isoDateOrDatetime.nullable().optional(),
    name: z.string().min(1),
    nextPaymentDate: isoDatetime.nullable(),
    notes: z.string().nullable().optional(),
    openingBalanceDate: isoDateOrDatetime,
    openingPrincipalBalance: finite,
    originalPrincipal: finite.nullable().optional(),
    outstandingPrincipal: finite,
    paymentDayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
    paymentFrequency: z.enum(['MONTHLY']),
    progressBasis: z.enum(['OPENING_BALANCE', 'ORIGINAL_PRINCIPAL']),
    progressPercentage: finite,
    providerName: z.string().nullable().optional(),
    rateType: z.enum(['FIXED', 'UNKNOWN', 'VARIABLE']),
    regularPaymentAmount: finite.nullable().optional(),
    remainingTermMonthsEstimated: z.number().int().nullable(),
    securedAsset: z.object({ currency: currencyCode, key: positiveId, name: z.string().min(1), value: finite.nullable() }).nullable().optional(),
    status: z.enum(['ACTIVE', 'CLOSED', 'PAID_OFF']),
    termMonths: positiveId.nullable().optional(),
    type: z.enum(['AUTO_LOAN', 'MORTGAGE', 'OTHER', 'PERSONAL_LOAN', 'STUDENT_LOAN']),
  })),
});

const authCallbackResponseSchema = z.object({
  appuserKey: z.union([z.string(), z.number()]).optional(),
});

const db = useTestDatabase();

const AS_OF_MID_MONTH = new Date('2026-11-20T14:00:00.000Z');
const CASHFLOW_FROM = Date.UTC(2026, 5, 1, 0, 0, 0);
const CASHFLOW_TO = Date.UTC(2026, 10, 20, 23, 59, 59, 999);
const COMPARISON_FROM = Date.UTC(2026, 9, 1, 0, 0, 0);
const COMPARISON_TO = Date.UTC(2026, 9, 20, 23, 59, 59, 999);
const CATEGORY_FROM = Date.UTC(2026, 10, 1, 0, 0, 0);
const CATEGORY_TO = AS_OF_MID_MONTH.getTime();

async function assertHomeEndpointsMatchMobileContract(server: express.Express, externalUserId: string) {
  const checks: [string, z.ZodType][] = [
    ['/v1/user/me/service-analytics', serviceAnalyticsSchema],
    ['/v1/user/me/profile', profileResponseSchema],
    ['/v1/user/me/preferences', preferencesSchema],
    ['/v1/user/me/onboarding', onboardingResponseSchema],
    ['/v1/user/me/push-preferences', pushPreferencesSchema],
    ['/v1/banking/alerts', bankAlertsResponseSchema],
    ['/v1/household', householdResponseSchema],
    ['/v1/account', accountsResponseSchema],
    ['/v1/account/transaction', transactionsResponseSchema],
    ['/v1/account/transaction/review-summary', reviewSummarySchema],
    [`/v1/account/cashflow?fromDate=${CASHFLOW_FROM}&toDate=${CASHFLOW_TO}&timezone=Europe%2FLisbon`, cashflowResponseSchema],
    [`/v1/account/cashflow?fromDate=${COMPARISON_FROM}&toDate=${COMPARISON_TO}&timezone=Europe%2FLisbon`, cashflowResponseSchema],
    [`/v1/account/transaction/category-spending?fromDate=${CATEGORY_FROM}&toDate=${CATEGORY_TO}&timezone=Europe%2FLisbon&limit=1`, categorySpendingResponseSchema],
    ['/v1/insights', insightsResponseSchema],
    ['/v1/portfolio', portfoliosResponseSchema],
    ['/v1/net-worth', netWorthResponseSchema],
    ['/v1/net-worth/history?granularity=monthly&months=12', netWorthHistoryResponseSchema],
    ['/v1/budget/full', budgetsResponseSchema],
    ['/v1/loan', loansResponseSchema],
  ];

  const responses: Record<string, unknown> = {};
  for (const [path, schema] of checks) {
    const res = await request(server).get(path).set(TEST_USER_HEADER, externalUserId);
    expect(res.status, `expected 200 for ${path}`).toBe(200);
    const parsed = schema.safeParse(res.body);
    expect(parsed.success, `schema drift on ${path}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`).toBe(true);
    responses[path] = res.body;
  }

  const budgetsBody = responses['/v1/budget/full'] as z.infer<typeof budgetsResponseSchema>;
  for (const budget of budgetsBody.budgets) {
    const path = `/v1/budget/${budget.budgetKey}/${budget.year}/${budget.month}`;
    const res = await request(server).get(path).set(TEST_USER_HEADER, externalUserId);
    expect(res.status, `expected 200 for ${path}`).toBe(200);
    const parsed = budgetMonthResponseSchema.safeParse(res.body);
    expect(parsed.success, `schema drift on ${path}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`).toBe(true);
  }

  return responses;
}

async function buildApp() {
  const server = express();
  server.use((_req, _res, next) => {
    RequestContext.create(db.orm.em, next);
  });
  server.use(express.json());
  server.use('/v1/instance', instanceRoutes);
  server.use('/v1/auth', optionalAuth, getUserOptional, authRoutes);
  for (const [mount, load] of Object.entries(AUTHED_MOUNTS)) {
    server.use(mount, ...authedTenant(), await load());
  }
  server.use(errorHandler);
  return server;
}

function demoAuth(): DemoAuthUserPort {
  const users = new Map<string, string>();
  return {
    ensureUser: ({ email }) => {
      const existing = users.get(email);
      if (existing) return Promise.resolve({ created: false, id: existing });
      const id = `demo-auth-${users.size + 1}`;
      users.set(email, id);
      return Promise.resolve({ created: true, id });
    },
  };
}

function reviewAuth(): ReviewAuthUserPort {
  const users = new Map<string, ReviewAuthUser>();
  return {
    ensureUser: ({ email, id, password }) => {
      const existing = users.get(id);
      users.set(id, { email, hasPassword: password !== undefined || Boolean(existing?.hasPassword), id });
      return Promise.resolve({ created: !existing, twoFactorDisabled: false });
    },
    findUserByEmail: (email) => Promise.resolve([...users.values()].find((user) => user.email === email) ?? null),
    findUserById: (id) => Promise.resolve(users.get(id) ?? null),
  };
}

async function seedMinimalCurrenciesAndStatus() {
  const em = db.em();
  const eur = em.create(Currency, { code: 'EUR', num: '978' }, { partial: true });
  const usd = em.create(Currency, { code: 'USD', num: '840' }, { partial: true });
  const activeStatus = em.create(TenantStatus, { description: 'Active' }, { partial: true });
  await em.flush();
  em.create(ExchangeRate, { date: '2026-11-20', fromCurrency: eur, rate: 1.08, toCurrency: usd }, { partial: true });
  em.create(ExchangeRate, { date: '2026-11-20', fromCurrency: usd, rate: 0.9259, toCurrency: eur }, { partial: true });
  await em.flush();
  return { activeStatus, eur, usd };
}

describe('mobile home-screen and sign-in HTTP contract', () => {
  let server: express.Express;

  beforeAll(async () => {
    server = await buildApp();
  });

  beforeEach(() => {
    DI.em = db.orm.em;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('matches every mobile home-screen schema for seeded review and demo households', async () => {
    await new ReferenceDataSeeder().run(db.em());
    await seedHousehold(db.em());

    await seedDemoHousehold({
      asOfDate: AS_OF_MID_MONTH,
      auth: demoAuth(),
      em: db.em(),
    });

    const review = await seedReviewAccount({
      asOfDate: AS_OF_MID_MONTH,
      auth: reviewAuth(),
      em: db.em(),
      email: 'review@example.com',
    });

    const reviewUser = await db.em().findOneOrFail(Appuser, { appuserKey: review.appuserKey });
    const demoUser = await db.em().findOneOrFail(Appuser, { emailAddress: demoPersona.email });

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(AS_OF_MID_MONTH);

    const reviewResponses = await assertHomeEndpointsMatchMobileContract(server, reviewUser.externalUserId);
    const reviewInsights = reviewResponses['/v1/insights'] as z.infer<typeof insightsResponseSchema>;
    // Mid-month guarantees both insight discriminators are exercised, not an empty list.
    expect(reviewInsights.insights.some((insight) => insight.type === 'budget_pace')).toBe(true);
    expect(reviewInsights.insights.some((insight) => insight.type === 'spending_vs_normal')).toBe(true);

    const demoResponses = await assertHomeEndpointsMatchMobileContract(server, demoUser.externalUserId);
    const demoPortfolios = demoResponses['/v1/portfolio'] as z.infer<typeof portfoliosResponseSchema>;
    expect(demoPortfolios.portfolios.length).toBeGreaterThanOrEqual(3);
  }, 240_000);

  it('matches startup and home-screen schemas for a newly provisioned user with no name or data', async () => {
    await seedMinimalCurrenciesAndStatus();

    const freshEm = db.em();
    const eur = await freshEm.findOneOrFail(Currency, { code: 'EUR' });
    const activeStatus = await freshEm.getRepository(TenantStatus).getActiveStatus();
    if (!activeStatus) throw new Error('Active tenant status missing');
    const freshUser = freshEm.create(Appuser, {
      currencyKey: eur,
      emailAddress: 'fresh@example.com',
      externalUserId: 'fresh-ext-1',
      recordActive: true,
    }, { partial: true });
    const freshTenant = freshEm.create(Tenant, {
      name: 'Fresh Household',
      ownerAppuserKey: freshUser,
      tentantStatusKey: activeStatus,
    }, { partial: true });
    freshEm.create(AppuserTenant, {
      appuserKey: freshUser,
      recordActive: true,
      role: HouseholdRole.OWNER,
      tenantKey: freshTenant,
    }, { partial: true });
    await freshEm.flush();

    const callbackRes = await request(server)
      .post('/v1/auth/callback')
      .set(TEST_USER_HEADER, freshUser.externalUserId)
      .send({ locale: 'en' });
    expect(callbackRes.status).toBe(200);
    expect(authCallbackResponseSchema.safeParse(callbackRes.body).success).toBe(true);

    const responses = await assertHomeEndpointsMatchMobileContract(server, freshUser.externalUserId);
    const profile = responses['/v1/user/me/profile'] as z.infer<typeof profileResponseSchema>;
    expect(profile.profile.firstName).toBeNull();
    expect(profile.profile.lastName).toBeNull();
  });

  it('populates user and portfolio currency codes on GET /v1/portfolio and PUT /v1/portfolio/:id across currencies', async () => {
    await seedMinimalCurrenciesAndStatus();
    const em = db.em();
    const eur = await em.findOneOrFail(Currency, { code: 'EUR' });
    const usd = await em.findOneOrFail(Currency, { code: 'USD' });
    const activeStatus = await em.getRepository(TenantStatus).getActiveStatus();
    if (!activeStatus) throw new Error('Active tenant status missing');

    const createHouseholdWithForeignPortfolio = async (
      email: string,
      externalUserId: string,
      userCurrency: Currency,
      portfolioCurrency: Currency,
    ) => {
      const user = em.create(Appuser, {
        currencyKey: userCurrency,
        emailAddress: email,
        externalUserId,
        firstName: 'Alex',
        lastName: 'Rivera',
        recordActive: true,
      }, { partial: true });
      const tenant = em.create(Tenant, {
        name: `${externalUserId} household`,
        ownerAppuserKey: user,
        tentantStatusKey: activeStatus,
      }, { partial: true });
      em.create(AppuserTenant, {
        appuserKey: user,
        recordActive: true,
        role: HouseholdRole.OWNER,
        tenantKey: tenant,
      }, { partial: true });
      const account = em.create(Account, {
        accountName: 'Brokerage Cash',
        accountOwnerAppuserKey: user,
        appuserCurrencyBalance: 1000,
        balance: 1000,
        currencyKey: portfolioCurrency,
        tenantKey: tenant,
      }, { partial: true });
      const portfolio = em.create(Portfolio, {
        accountBalanceMode: PortfolioAccountBalanceMode.CASH_ONLY,
        currencyKey: portfolioCurrency,
        description: 'Foreign currency portfolio',
        linkedAccountKey: account,
        name: `${portfolioCurrency.code} Portfolio`,
        portfolioOwnerAppuserKey: user,
        tenantKey: tenant,
      }, { partial: true });
      await em.flush();
      return { account, portfolio, user };
    };

    const eurUserWithUsdPortfolio = await createHouseholdWithForeignPortfolio('eur-user@example.com', 'eur-user-ext', eur, usd);
    const usdUserWithEurPortfolio = await createHouseholdWithForeignPortfolio('usd-user@example.com', 'usd-user-ext', usd, eur);

    // EUR user owning only a USD portfolio: appuserCurrencyCode must still be populated as 'EUR'.
    const eurRes = await request(server).get('/v1/portfolio').set(TEST_USER_HEADER, eurUserWithUsdPortfolio.user.externalUserId);
    expect(eurRes.status).toBe(200);
    const parsedEur = portfoliosResponseSchema.parse(eurRes.body);
    expect(parsedEur.portfolios).toHaveLength(1);
    expect(parsedEur.portfolios[0]?.appuserCurrencyCode).toBe('EUR');
    expect(parsedEur.portfolios[0]?.currencyKey.code).toBe('USD');

    // USD user owning only an EUR portfolio: appuserCurrencyCode must be 'USD', and dashboard must report 'USD' (not fallback 'EUR').
    const usdRes = await request(server).get('/v1/portfolio').set(TEST_USER_HEADER, usdUserWithEurPortfolio.user.externalUserId);
    expect(usdRes.status).toBe(200);
    const parsedUsd = portfoliosResponseSchema.parse(usdRes.body);
    expect(parsedUsd.portfolios).toHaveLength(1);
    expect(parsedUsd.portfolios[0]?.appuserCurrencyCode).toBe('USD');
    expect(parsedUsd.portfolios[0]?.currencyKey.code).toBe('EUR');

    const usdDashRes = await request(server)
      .get('/v1/portfolio/dashboard?period=YTD&include=feeConversion,periodReturns')
      .set(TEST_USER_HEADER, usdUserWithEurPortfolio.user.externalUserId);
    expect(usdDashRes.status).toBe(200);
    expect((usdDashRes.body as { summary: { currency: string } }).summary.currency).toBe('USD');

    // PUT /v1/portfolio/:id without currencyId must still populate currencyKey.code and preserve accountLink.
    const updateRes = await request(server)
      .put(`/v1/portfolio/${eurUserWithUsdPortfolio.portfolio.portfolioKey}`)
      .set(TEST_USER_HEADER, eurUserWithUsdPortfolio.user.externalUserId)
      .send({ name: 'Renamed US Portfolio' });
    expect(updateRes.status).toBe(200);
    const parsedUpdate = portfolioSettingsResponseSchema.parse(updateRes.body);
    expect(parsedUpdate.portfolio.currencyKey.code).toBe('USD');
    expect(parsedUpdate.portfolio.name).toBe('Renamed US Portfolio');
    expect(parsedUpdate.portfolio.accountLink).toEqual({
      accountKey: eurUserWithUsdPortfolio.account.accountKey,
      accountName: 'Brokerage Cash',
      mode: 'cash_only',
    });
  });
});
