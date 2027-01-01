import { describe, vi } from 'vitest';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('../../app.js', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

import { addCategory, addTransaction, type Household } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AssistantAuditEventType, AssistantAuditLog } from '@entity/AssistantAuditLog';
import { AssistantProposalKind, AssistantProposalSource } from '@entity/AssistantProposal';
import assistantRoutes from '@route/assistant';
import type { ProposalPayload } from '@service/assistant-proposal/assistant-proposal-payload';
import { createProposal } from '@service/assistant-proposal/assistant-proposal.service';

import { type DocumentedCase, itAnswersAsDocumented } from './__helpers__/documented-responses';

describe('the assistant responses match the document', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const assistant = tenantHttp('/v1/assistant', assistantRoutes);

  /** One proposal of each kind, and one the person dismissed. */
  const proposals = async (household: Household) => {
    const em = db.em();
    const [groceries, dining] = [await addCategory(em, household, 'Groceries'), await addCategory(em, household, 'Dining')];
    const transaction = await addTransaction(em, household, { amount: -12, category: dining, date: new Date(), status: 'BOOKED' });
    const ids = { transactionIds: [transaction.transactionKey] };
    const payloads: ProposalPayload[] = [
      { kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS, payload: { ...ids, categoryId: groceries.categoryKey } },
      { kind: AssistantProposalKind.MARK_TRANSACTIONS_REVIEWED, payload: ids },
      { kind: AssistantProposalKind.UPDATE_TRANSACTION_NOTE, payload: { note: 'Shared', transactionId: transaction.transactionKey } },
    ];
    const created: number[] = [];
    for (const payload of payloads) {
      const request = db.em();
      setTenantContext(request, { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey });
      const result = await createProposal(request, { appuser: household.appuser, tenant: household.tenant }, { source: AssistantProposalSource.ASSISTANT }, payload);
      if (result.status !== 'proposed') throw new Error(result.reason);
      created.push(result.proposal.id);
    }
    return created;
  };

  const cases: DocumentedCase[] = [
    {
      call: (household) => assistant.as(household.appuser).get('/v1/assistant/consent'),
      route: 'GET /v1/assistant/consent',
      variant: 'never asked',
    },
    {
      call: async (household) => {
        for (const assistantEnabled of [true, false]) await assistant.as(household.appuser).post('/v1/assistant/consent').send({ assistantEnabled, launcherHidden: true }).expect(200);
        return assistant.as(household.appuser).get('/v1/assistant/consent');
      },
      route: 'GET /v1/assistant/consent',
      variant: 'given and withdrawn',
    },
    {
      call: async (household) => {
        const em = db.em();
        const event = { appuserKey: household.appuser, conversationId: 'conversation-1', tenantKey: household.tenant };
        em.create(AssistantAuditLog, { ...event, eventType: AssistantAuditEventType.TOOL_CALLED, metadata: { dataCategory: 'accounts', dateRange: '2026-12-01 to 2026-12-31', denialReason: 'not allowed', granularity: 'month', period: '2026-12', recordCount: 2, status: 'ok' }, toolName: 'list_accounts' }, { partial: true });
        em.create(AssistantAuditLog, { ...event, eventType: AssistantAuditEventType.RESPONSE_COMPLETED }, { partial: true });
        await em.flush();
        return assistant.as(household.appuser).get('/v1/assistant/audit-log');
      },
      route: 'GET /v1/assistant/audit-log',
    },
    {
      call: async (household) => {
        await proposals(household);
        return assistant.as(household.appuser).get('/v1/assistant/proposals');
      },
      route: 'GET /v1/assistant/proposals',
      variant: 'pending',
    },
    {
      call: async (household) => {
        const [first] = await proposals(household);
        await assistant.as(household.appuser).post(`/v1/assistant/proposals/${first}/reject`).expect(200);
        return assistant.as(household.appuser).get('/v1/assistant/proposals?status=rejected');
      },
      route: 'GET /v1/assistant/proposals',
      variant: 'dismissed',
    },
  ];

  itAnswersAsDocumented(db, cases);
});
