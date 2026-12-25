import { RequestContext } from '@mikro-orm/postgresql';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { addAccount, addCategory, addPartner, addShare, addTransaction, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { ApiToken } from '@entity/ApiToken';
import { AssistantAuditLog, AssistantAuditSource } from '@entity/AssistantAuditLog';
import { AssistantProposal, AssistantProposalSource, AssistantProposalStatus } from '@entity/AssistantProposal';
import { Transaction } from '@entity/Transaction';
import { errorHandler } from '@middleware/error-handler';
import { resetMcpAuthFailures } from '@middleware/mcp-auth';
import mcpRoutes from '@route/mcp';
import { createApiToken, hashApiToken } from '@service/api-token/api-token.service';
import { resetMcpToolCallWindows } from '@service/mcp/mcp-rate-limit.service';
import { FRONTEND_URL } from '@utils/constants';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase();

function mcpApp() {
  const app = express();
  app.use((_req, _res, next) => {
    RequestContext.create(db.orm.em, next);
  });
  app.use(express.json());
  app.use('/v1/mcp', mcpRoutes);
  app.use(errorHandler);
  return request(app);
}

const initialize = {
  id: 1,
  jsonrpc: '2.0',
  method: 'initialize',
  params: { capabilities: {}, clientInfo: { name: 'test-client', version: '1.0.0' }, protocolVersion: '2025-11-25' },
};

describe('POST /v1/mcp', () => {
  beforeEach(async () => {
    resetMcpToolCallWindows();
    await resetMcpAuthFailures();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function seedToken(scopes: ('mcp:propose' | 'mcp:read' | 'read' | 'write')[] = ['mcp:read']) {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const { apiToken, token } = await createApiToken(
      { appuser: household.appuser, expiresInDays: 30, name: 'AI client', scopes, tenant: household.tenant },
      em,
    );
    return { apiToken, household, partner, token };
  }

  const post = (token: null | string, body: unknown) => {
    const agent = mcpApp().post('/v1/mcp').set('Accept', 'application/json, text/event-stream').set('Content-Type', 'application/json');
    return token === null ? agent.send(body as object) : agent.set('Authorization', `Bearer ${token}`).send(body as object);
  };

  it('answers initialize with the server identity and tool capability', async () => {
    const { token } = await seedToken();

    const response = await post(token, initialize);

    expect(response.status).toBe(200);
    expect(response.body.result).toMatchObject({
      capabilities: { tools: expect.any(Object) },
      serverInfo: { name: 'wondermoney', title: 'WonderMoney', websiteUrl: FRONTEND_URL },
    });
    expect(response.body.result.serverInfo.icons).toEqual([expect.objectContaining({ mimeType: 'image/png', src: `${FRONTEND_URL}/wondermoney-icon.png` })]);
    expect(response.body.result.protocolVersion).toEqual(expect.any(String));
  });

  it('lists every read-only tool, including the new search and list tools', async () => {
    const { token } = await seedToken();

    const response = await post(token, { id: 2, jsonrpc: '2.0', method: 'tools/list' });

    expect(response.status).toBe(200);
    const names = (response.body.result.tools as { name: string }[]).map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining([
      'compare_budget_periods',
      'get_account_balance_summary',
      'get_budget_status',
      'get_cashflow_summary',
      'get_goal_progress_summary',
      'get_insights',
      'get_large_transactions_summary',
      'get_net_worth_summary',
      'get_portfolio_income_summary',
      'get_portfolio_summary',
      'get_recurring_payments_summary',
      'get_spending_by_category',
      'get_spending_trend',
      'list_accounts',
      'list_budgets',
      'list_categories',
      'search_transactions',
    ]));
    expect(names).toHaveLength(17);
  });

  it('calls a tool and returns its real data', async () => {
    const { household, token } = await seedToken();
    await addAccount(db.em(), household, { appuserCurrencyBalance: 321, name: 'MCP account' });

    const response = await post(token, {
      id: 3,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: {}, name: 'list_accounts' },
    });

    expect(response.status).toBe(200);
    expect(response.body.result.isError).toBeUndefined();
    const data = JSON.parse(response.body.result.content[0].text) as { accounts: { name: string }[] };
    expect(data.accounts.map((account) => account.name)).toContain('MCP account');
  });

  it('never returns another household\'s data or a partner\'s private account', async () => {
    const em = db.em();
    const { household, partner, token } = await seedToken();
    await addAccount(em, household, { appuserCurrencyBalance: 900, isPrivate: true, name: 'Partner private', owner: partner });
    const other = await seedHousehold(em);
    await addAccount(em, other, { appuserCurrencyBalance: 700, name: 'Other household' });

    const response = await post(token, {
      id: 4,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: {}, name: 'list_accounts' },
    });

    const data = JSON.parse(response.body.result.content[0].text) as { accounts: { name: string }[] };
    const names = data.accounts.map((account) => account.name);
    expect(names).not.toContain('Partner private');
    expect(names).not.toContain('Other household');
  });

  it('lists a partner\'s private account once it is shared with the token\'s member', async () => {
    const em = db.em();
    const { household, partner, token } = await seedToken();
    const shared = await addAccount(em, household, { appuserCurrencyBalance: 900, isPrivate: true, name: 'Shared with me', owner: partner });
    await addAccount(em, household, { appuserCurrencyBalance: 800, isPrivate: true, name: 'Still hidden', owner: partner });
    await addShare(em, household, shared, household.appuser, 'read');

    const response = await post(token, { id: 5, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'list_accounts' } });

    const names = (JSON.parse(response.body.result.content[0].text) as { accounts: { name: string }[] }).accounts.map((account) => account.name);
    expect(names).toContain('Shared with me');
    expect(names).not.toContain('Still hidden');
  });

  it('rejects a revoked token with 401', async () => {
    const { apiToken, token } = await seedToken();
    const em = db.em();
    const row = await em.findOne(ApiToken, { apiTokenKey: apiToken.apiTokenKey });
    if (!row) throw new Error('token row missing');
    row.revokedAt = new Date();
    await em.flush();

    const response = await post(token, initialize);

    expect(response.status).toBe(401);
  });

  it('rejects an expired token with 401', async () => {
    const { token } = await seedToken();
    await db.em().nativeUpdate(ApiToken, { secretHash: hashApiToken(token) }, { expiresAt: new Date(Date.now() - 1_000) });

    const response = await post(token, initialize);

    expect(response.status).toBe(401);
  });

  it('rejects a token without mcp:read with 403', async () => {
    const { token } = await seedToken(['read', 'write']);

    const response = await post(token, initialize);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('api_token_scope_required');
  });

  it('rejects a session cookie on this route', async () => {
    const response = await mcpApp()
      .post('/v1/mcp')
      .set('Cookie', 'better-auth.session_token=a-real-looking-session')
      .set('Content-Type', 'application/json')
      .send(initialize);

    expect(response.status).toBe(401);
  });

  it('leaves junk tokens to the per-IP backstop while OAuth is off, as before', async () => {
    const { token } = await seedToken();
    for (let i = 0; i < 301; i += 1) expect((await post(`wm_pat_unknown${i}`, initialize)).status).toBe(401);
    expect((await post(token, initialize)).status).toBe(200);
  });

  it('with OAuth on, refuses unknown personal tokens from one address past 300 a quarter hour, before looking them up', async () => {
    vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
    const { apiToken, token } = await seedToken();
    for (let i = 0; i < 300; i += 1) expect((await post(`wm_pat_unknown${i}`, initialize)).status).toBe(401);

    const overBudget = await post('wm_pat_unknown301', initialize);
    expect(overBudget.status).toBe(429);
    expect(Number(overBudget.headers['retry-after'])).toBeGreaterThan(0);
    // Over budget, a personal token from that address is refused before its lookup, so its
    // last use is not recorded.
    expect((await post(token, initialize)).status).toBe(429);
    expect((await db.em().findOneOrFail(ApiToken, { apiTokenKey: apiToken.apiTokenKey })).lastUsedAt ?? null).toBeNull();
  });

  it('does not count an expired or revoked personal token as a failed authentication', async () => {
    vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
    const { token } = await seedToken();
    await db.em().nativeUpdate(ApiToken, { secretHash: hashApiToken(token) }, { expiresAt: new Date(Date.now() - 1_000) });

    for (let i = 0; i < 301; i += 1) expect((await post(token, initialize)).status).toBe(401);
  });

  it('answers 404 when MCP_ENABLED is false', async () => {
    const { token } = await seedToken();
    vi.stubEnv('MCP_ENABLED', 'false');

    const response = await post(token, initialize);

    expect(response.status).toBe(404);
  });

  it('writes an audit entry without financial values', async () => {
    const { household, token } = await seedToken();
    const account = await addAccount(db.em(), household, { appuserCurrencyBalance: 1234.56, name: 'Audited account' });

    await post(token, {
      id: 5,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: {}, name: 'list_accounts' },
    });

    const entries = await db.em().find(AssistantAuditLog, {});
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    if (!entry) throw new Error('audit entry missing');
    expect(entry).toMatchObject({ source: AssistantAuditSource.MCP, toolName: 'list_accounts' });
    expect(entry.apiTokenKey?.apiTokenKey).toEqual(expect.any(Number));
    const serialised = JSON.stringify(entry.metadata ?? {});
    expect(serialised).not.toContain('1234.56');
    expect(serialised).not.toContain(account.accountName);
  });

  it('caps tool calls per token per minute', async () => {
    const { token } = await seedToken();
    vi.stubEnv('MCP_TOOL_CALLS_PER_MINUTE', '2');
    const call = () => post(token, {
      id: 6,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: {}, name: 'list_accounts' },
    });

    expect((await call()).body.result.isError).toBeUndefined();
    expect((await call()).body.result.isError).toBeUndefined();
    const third = await call();
    expect(third.body.result.isError).toBe(true);
    expect(JSON.stringify(third.body.result)).toMatch(/too many tool calls/i);
  });

  describe('the mcp:propose scope', () => {
    const PROPOSE_TOOLS = ['propose_categorize_transactions', 'propose_mark_transactions_reviewed', 'propose_update_transaction_note'];
    const listTools = async (token: string) =>
      ((await post(token, { id: 10, jsonrpc: '2.0', method: 'tools/list' })).body.result.tools as { name: string }[]).map((tool) => tool.name);
    const proposeReviewed = (token: string, transactionIds: number[]) => post(token, {
      id: 11,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: { transactionIds }, name: 'propose_mark_transactions_reviewed' },
    });

    it('offers the propose tools only to a token that carries it', async () => {
      const readOnly = await seedToken(['mcp:read']);
      const proposeOnly = await seedToken(['mcp:propose']);
      const both = await seedToken(['mcp:read', 'mcp:propose']);

      expect(await listTools(readOnly.token)).not.toEqual(expect.arrayContaining([PROPOSE_TOOLS[0]]));
      expect((await listTools(proposeOnly.token)).sort()).toEqual(PROPOSE_TOOLS);
      expect(await listTools(both.token)).toEqual(expect.arrayContaining([...PROPOSE_TOOLS, 'search_transactions']));
    });

    it('lets an MCP client draft a proposal, recorded against its token, without changing the transaction', async () => {
      const { apiToken, household, token } = await seedToken(['mcp:read', 'mcp:propose']);
      const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });

      const response = await proposeReviewed(token, [transaction.transactionKey]);

      expect(response.body.result.isError).toBeUndefined();
      const data = JSON.parse(response.body.result.content[0].text) as { proposal: { id: number; status: string }; status: string };
      expect(data).toMatchObject({ proposal: { status: 'pending' }, status: 'proposed' });
      const row = await db.em().findOneOrFail(AssistantProposal, { assistantProposalKey: data.proposal.id }, { filters: false });
      expect({ source: row.source, status: row.status, token: row.apiTokenKey?.apiTokenKey }).toEqual({ source: AssistantProposalSource.MCP, status: AssistantProposalStatus.PENDING, token: apiToken.apiTokenKey });
      expect(await db.em().findOneOrFail(Transaction, { transactionKey: transaction.transactionKey }, { filters: false })).toMatchObject({ reviewed: false });
    });

    it('cannot propose with an mcp:read token', async () => {
      const { household, token } = await seedToken(['mcp:read']);
      const transaction = await addTransaction(db.em(), household, { amount: -12, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });

      const response = await proposeReviewed(token, [transaction.transactionKey]);

      expect(response.body.error ?? response.body.result?.isError).toBeTruthy();
      expect(await db.em().count(AssistantProposal, {}, { filters: false })).toBe(0);
    });

    const callTool = (token: string, name: string, args: Record<string, unknown>) => post(token, {
      id: 12,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: args, name },
    });

    /** A categorised transaction whose description, note and category name carry a marker. */
    async function seedMarkedTransaction(household: Awaited<ReturnType<typeof seedHousehold>>) {
      const em = db.em();
      const category = await addCategory(em, household, 'Marker category');
      const target = await addCategory(em, household, 'Marker target');
      const transaction = await addTransaction(em, household, { amount: -12, category, date: new Date('2026-11-02T12:00:00Z'), status: 'BOOKED' });
      await em.nativeUpdate(Transaction, { transactionKey: transaction.transactionKey }, { description: 'Marker payee', notes: 'Marker note' });
      return { target, transaction };
    }

    const proposeEach = async (token: string, transactionId: number, categoryId: number) => [
      await callTool(token, 'propose_categorize_transactions', { categoryId, transactionIds: [transactionId] }),
      await callTool(token, 'propose_mark_transactions_reviewed', { transactionIds: [transactionId] }),
      await callTool(token, 'propose_update_transaction_note', { note: '', transactionId }),
    ];

    it('answers a token without mcp:read with the proposal id, status, a generic summary and the expiry, never the transaction', async () => {
      const { household, token } = await seedToken(['mcp:propose']);
      const { target, transaction } = await seedMarkedTransaction(household);

      const responses = await proposeEach(token, transaction.transactionKey, target.categoryKey);

      const fields = [];
      for (const response of responses) {
        expect(response.body.result.isError).toBeUndefined();
        const serialised = JSON.stringify(response.body.result);
        for (const marker of ['Marker', '2026-11-02', 'before']) expect(serialised).not.toContain(marker);
        const data = JSON.parse(response.body.result.content[0].text) as { proposal: Record<string, unknown>; status: string };
        expect(response.body.result.structuredContent).toEqual(data);
        expect(Object.keys(data).sort()).toEqual(['proposal', 'status']);
        expect(data.status).toBe('proposed');
        expect(Object.keys(data.proposal).sort()).toEqual(['changeCount', 'expiresAt', 'field', 'id', 'status', 'summary']);
        expect(data.proposal).toMatchObject({ changeCount: 1, expiresAt: expect.any(String), id: expect.any(Number), status: 'pending', summary: expect.any(String) });
        fields.push(data.proposal['field']);
      }
      expect(fields).toEqual(['category', 'reviewed', 'note']);
      expect(await db.em().count(AssistantProposal, { status: AssistantProposalStatus.PENDING }, { filters: false })).toBe(3);
    });

    it('keeps the before/after preview for a token that also carries mcp:read', async () => {
      const { household, token } = await seedToken(['mcp:read', 'mcp:propose']);
      const { target, transaction } = await seedMarkedTransaction(household);

      const responses = await proposeEach(token, transaction.transactionKey, target.categoryKey);

      const changes = responses.map((response) => (JSON.parse(response.body.result.content[0].text) as { proposal: { changes: unknown[] } }).proposal.changes[0]);
      const common = { description: 'Marker payee', transactionDate: '2026-11-02T12:00:00.000Z', transactionId: transaction.transactionKey };
      expect(changes).toEqual([
        { ...common, after: 'Marker target', afterIsSystemCategory: false, before: 'Marker category', beforeIsSystemCategory: false, field: 'category' },
        { ...common, after: true, before: false, field: 'reviewed' },
        { ...common, after: null, before: 'Marker note', field: 'note' },
      ]);
    });

    it('refuses an unknown, another household\'s, a hidden private and a read-only transaction with one identical answer', async () => {
      const em = db.em();
      const { household, partner, token } = await seedToken(['mcp:propose']);
      const mine = await addTransaction(em, household, { amount: -5, date: new Date('2026-11-01T12:00:00Z'), status: 'BOOKED' });
      const category = await addCategory(em, household, 'Usable');
      const hiddenPrivate = await addAccount(em, household, { isPrivate: true, name: 'Partner private', owner: partner });
      const readOnly = await addAccount(em, household, { isPrivate: true, name: 'Shared to read', owner: partner });
      await addShare(em, household, readOnly, household.appuser, 'read');
      const other = await seedHousehold(em);
      const date = new Date('2026-11-02T12:00:00Z');
      const foreignRow = await addTransaction(em, other, { amount: -40, date, status: 'BOOKED' });
      const hiddenRow = await addTransaction(em, household, { account: hiddenPrivate, amount: -50, appuser: partner, date, status: 'BOOKED' });
      const readOnlyRow = await addTransaction(em, household, { account: readOnly, amount: -60, appuser: partner, date, status: 'BOOKED' });
      const unknownId = Math.max(foreignRow.transactionKey, hiddenRow.transactionKey, readOnlyRow.transactionKey) + 1000;

      const answers = [];
      for (const id of [unknownId, foreignRow.transactionKey, hiddenRow.transactionKey, readOnlyRow.transactionKey]) {
        const alone = await proposeEach(token, id, category.categoryKey);
        // One bad id among good ones refuses the whole proposal, the same way.
        const mixed = await callTool(token, 'propose_mark_transactions_reviewed', { transactionIds: [mine.transactionKey, id] });
        answers.push(JSON.stringify([...alone, mixed].map((response): unknown => response.body.result)));
      }

      expect(new Set(answers).size).toBe(1);
      expect(JSON.parse(answers[0] ?? '[]')).toEqual(Array.from({ length: 4 }, (): unknown => expect.objectContaining({ structuredContent: { reason: 'transaction_unavailable', status: 'refused' } })));
      expect(await db.em().count(AssistantProposal, {}, { filters: false })).toBe(0);
    });

    it('refuses an unusable category the same way whether or not the transaction is one the token may change', async () => {
      const em = db.em();
      const { household, token } = await seedToken(['mcp:propose']);
      const mine = await addTransaction(em, household, { amount: -5, date: new Date('2026-11-01T12:00:00Z'), status: 'BOOKED' });
      const other = await seedHousehold(em);
      const foreignCategory = await addCategory(em, other, 'Not ours');

      const categorize = (id: number) => callTool(token, 'propose_categorize_transactions', { categoryId: foreignCategory.categoryKey, transactionIds: [id] });
      const withMine = await categorize(mine.transactionKey);
      const withUnknown = await categorize(mine.transactionKey + 1000);

      expect(withMine.body.result).toEqual(withUnknown.body.result);
      expect(await db.em().count(AssistantProposal, {}, { filters: false })).toBe(0);
    });

    it('refuses a plain read token at the endpoint', async () => {
      const { token } = await seedToken(['read']);

      const response = await post(token, initialize);

      expect(response.status).toBe(403);
      expect(await db.em().count(AssistantProposal, {}, { filters: false })).toBe(0);
    });
  });
});
