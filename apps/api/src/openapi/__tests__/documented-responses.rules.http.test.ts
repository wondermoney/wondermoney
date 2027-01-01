import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { randomUUID } from 'node:crypto';

import { addCategory, addMerchant, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import operationRoutes from '@route/background-operation';
import ruleRoutes from '@route/rule';
import tagRoutes from '@route/tag';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

describe('the rule, tag and operation responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const operations = tenantHttp('/v1/operations', operationRoutes);
  const rules = tenantHttp('/v1/rule', ruleRoutes);
  const tags = tenantHttp('/v1/tag', tagRoutes);

  const tag = async (household: Household) => {
    const { body } = await tags.as(household.appuser).post('/v1/tag').send({ color: '#aabbcc', name: 'Holiday' }).expect(201);
    return (body as { tag: { tagKey: number } }).tag;
  };

  /** Two rules that use every kind of condition and action between them. */
  const everyKindOfRule = async (household: Household) => {
    const em = db.em();
    const category = await addCategory(em, household, 'Groceries');
    const merchant = await addMerchant(em, household, 'Corner shop');
    await addTransaction(em, household, { amount: -5, date: new Date(), merchant, status: 'BOOKED' });
    const { tagKey } = await tag(household);
    await rules.as(household.appuser).post('/v1/rule').send({
      actions: [
        { categoryId: category.categoryKey, type: 'set_category' },
        { merchantId: merchant.transactionMerchantKey, type: 'set_merchant' },
        { type: 'set_description', value: 'Weekly shop' },
        { type: 'set_notes', value: 'By rule' },
        { type: 'mark_reviewed' },
        { type: 'hide' },
        { tagIds: [tagKey], type: 'add_tags' },
      ],
      conditions: [
        { field: 'description', operator: 'contains', source: 'raw', value: 'shop' },
        { field: 'merchant', operator: 'equals', value: 'Corner shop' },
        { field: 'amount', operator: 'gt', value: 5 },
        { field: 'amount', max: 50, min: 5, operator: 'between' },
        { field: 'direction', operator: 'is', value: 'out' },
        { field: 'account', operator: 'in', values: [household.account.accountKey] },
        { field: 'category', operator: 'not_in', values: [category.categoryKey, 'uncategorized'] },
        { field: 'transactionType', operator: 'in', values: [household.types.cardPayment.name] },
        { field: 'currency', operator: 'in', values: ['EUR'] },
      ],
      match: 'any',
      name: 'Shopping',
      stopProcessing: true,
    }).expect(201);
    await rules.as(household.appuser).post('/v1/rule').send({
      actions: [{ merchantName: 'Cafe', type: 'set_merchant' }],
      conditions: [{ field: 'category', operator: 'in', values: ['uncategorized'] }],
      name: 'Coffee',
    }).expect(201);
  };

  const operation = async (household: Household, input: Partial<BackgroundOperation>) => {
    const em = db.em();
    const correlationId = `account.recalculate:${randomUUID()}`;
    em.create(BackgroundOperation, { appuserKey: household.appuser, attemptCount: 1, correlationId, operationType: 'account.recalculate', queueProvider: 'pg-boss', resourceId: `account:${household.account.accountKey}`, retryable: false, tenantKey: household.tenant, ...input }, { partial: true });
    await em.flush();
    return operations.as(household.appuser).get(`/v1/operations/${correlationId}`);
  };

  const cases: DocumentedCase[] = [
    // -------------------------------------------------------------------------
    // Rules and tags
    // -------------------------------------------------------------------------
    {
      call: async (household) => {
        await everyKindOfRule(household);
        return rules.as(household.appuser).get('/v1/rule');
      },
      route: 'GET /v1/rule',
    },
    {
      call: async (household) => {
        await everyKindOfRule(household);
        return rules.as(household.appuser).get('/v1/rule/export');
      },
      route: 'GET /v1/rule/export',
    },
    {
      call: (household) => rules.as(household.appuser).get('/v1/rule/presets?language=pt&region=PT'),
      route: 'GET /v1/rule/presets',
      sends: { suggested: 'pt-PT' },
    },
    {
      call: (household) => rules.as(household.appuser).get('/v1/rule/presets/pt-PT'),
      route: 'GET /v1/rule/presets/:code',
    },
    {
      call: async (household) => {
        await tag(household);
        return tags.as(household.appuser).get('/v1/tag');
      },
      route: 'GET /v1/tag',
    },

    // -------------------------------------------------------------------------
    // Operations
    // -------------------------------------------------------------------------
    {
      call: (household) => operation(household, { errorCode: 'example_error', finishedAt: new Date(), lastHeartbeatAt: new Date(), progress: { processed: 3, total: 4 }, queuedAt: new Date(), retryable: true, stage: 'account.recalculate:complete', startedAt: new Date(), status: BackgroundOperationStatus.FAILED }),
      route: 'GET /v1/operations/:operationId',
      variant: 'ended',
    },
    {
      call: (household) => operation(household, { status: BackgroundOperationStatus.QUEUED }),
      route: 'GET /v1/operations/:operationId',
      variant: 'just queued',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
