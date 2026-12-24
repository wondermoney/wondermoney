import { setTimeout as sleep } from 'node:timers/promises';

import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const chatModel = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());
vi.mock('@service/ai/ai-model', () => ({ resolveChatModel: chatModel.resolve }));

import type { EntityManager, EventSubscriber, FlushEventArgs, TransactionEventArgs } from '@mikro-orm/core';
import { RequestContext } from '@mikro-orm/postgresql';

import { addAccount, addPartner, addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp } from '@app/__tests__/__helpers__/tenant-http';
import { AssistantAuditLog } from '@entity/AssistantAuditLog';
import { AssistantConsent } from '@entity/AssistantConsent';
import { AssistantProposal } from '@entity/AssistantProposal';
import { Transaction } from '@entity/Transaction';
import { errorHandler } from '@middleware/error-handler';
import assistantRoutes from '@route/assistant';
import mcpRoutes from '@route/mcp';
import { AI_PROPOSAL_TOOL_DEFINITIONS } from '@service/ai-tools/ai-proposal-tools.service';
import type { AiToolName } from '@service/ai-tools/ai-tool-types';
import { AI_TOOL_DEFINITIONS } from '@service/ai-tools/ai-tools.service';
import { createApiToken } from '@service/api-token/api-token.service';
import { resetMcpToolCallWindows } from '@service/mcp/mcp-rate-limit.service';

const HOLD_LIMIT_MS = 5000;

interface Call { input: Record<string, unknown>; name: AiToolName }

interface Hold {
  at: 'committed' | 'open';
  entity: Written;
  held: PromiseWithResolvers<void>;
  reached: boolean;
  release: PromiseWithResolvers<void>;
  waited: boolean;
  writer?: EntityManager;
}

type Outcome = Record<string, unknown> | { failed: string };
type Written = typeof AssistantAuditLog | typeof AssistantProposal;

/** Yesterday, so the period tools and the default search range cover the seeded rows. */
const date = new Date(Date.now() - 24 * 60 * 60 * 1000);
const READS: Call[] = AI_TOOL_DEFINITIONS.map((definition) => ({ input: {}, name: definition.name }));

/**
 * Holds the first flush that writes `entity` at one point of its transaction until every other
 * tool call of the turn has finished, and starts those only once it is held. So the calls overlap
 * the write every time, not when the timing happens to allow it.
 */
class Overlap implements EventSubscriber {
  private current?: Hold;

  afterTransactionCommit(args: TransactionEventArgs) {
    return this.hold('committed', args.em);
  }

  beforeTransactionCommit(args: TransactionEventArgs) {
    return this.hold('open', args.em);
  }

  end() {
    this.current?.release.resolve();
    this.current = undefined;
  }

  onFlush(args: FlushEventArgs) {
    if (!this.current || this.current.writer) return Promise.resolve();
    const { entity } = this.current;
    if (args.uow.getChangeSets().some((change) => change.entity instanceof entity)) this.current.writer = args.em;
    return Promise.resolve();
  }

  /** The write `writer` makes to `entity` is held `at` that point while the calls named in `beside` run. */
  start(entity: Written, at: 'committed' | 'open', beside: readonly AiToolName[]) {
    const current: Hold = { at, entity, held: Promise.withResolvers<void>(), reached: false, release: Promise.withResolvers<void>(), waited: false };
    this.current = current;
    let running = beside.length;
    for (const definition of [...AI_TOOL_DEFINITIONS, ...AI_PROPOSAL_TOOL_DEFINITIONS].filter((tool) => beside.includes(tool.name))) {
      const execute = definition.execute.bind(definition);
      vi.spyOn(definition, 'execute').mockImplementation(async (input, context) => {
        await Promise.race([current.held.promise, sleep(HOLD_LIMIT_MS)]);
        try {
          return await execute(input, context);
        } finally {
          running -= 1;
          if (running === 0) current.release.resolve();
        }
      });
    }
    /** The write was held, and every other call finished without waiting for it. */
    return { ranBeside: () => current.reached && !current.waited, writer: () => current.writer };
  }

  private async hold(at: 'committed' | 'open', em: EntityManager) {
    const current = this.current;
    if (current?.at !== at || current.writer !== em) return;
    current.reached = true;
    current.held.resolve();
    // Not for ever: a call that waits for this very write would otherwise never finish.
    current.waited = await Promise.race([current.release.promise.then(() => false), sleep(HOLD_LIMIT_MS, true)]);
  }
}

/*
 * One turn's tool calls run at once, on one request. A flush keeps its transaction on the
 * EntityManager it runs on, so a write on the request's own would take the calls beside it into
 * that transaction, or fail them. Several connections need a real server.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('tool calls running beside a write in one request', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const overlap = new Overlap();
  const assistant = tenantHttp('/v1/assistant', assistantRoutes);

  beforeAll(() => {
    db.orm.em.getEventManager().registerSubscriber(overlap);
  });
  beforeEach(() => {
    vi.stubEnv('AI_BASE_URL', 'http://localhost:11434/v1');
    vi.stubEnv('AI_MODEL', 'llama3.1');
    resetMcpToolCallWindows();
  });
  afterEach(() => {
    overlap.end();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  async function seed() {
    const em = db.em();
    const household = await seedHousehold(em);
    const partner = await addPartner(em, household);
    const other = await seedHousehold(em);
    const hidden = await addAccount(em, household, { isPrivate: true, name: 'Partner private', owner: partner });
    const mine = await addTransaction(em, household, { amount: -12, date, status: 'BOOKED' });
    const hiddenRow = await addTransaction(em, household, { account: hidden, amount: -50, appuser: partner, date, status: 'BOOKED' });
    const otherRow = await addTransaction(em, other, { amount: -40, date, status: 'BOOKED' });
    em.create(AssistantConsent, { appuserKey: household.appuser, assistantEnabled: true, tenantKey: household.tenant }, { partial: true });
    await em.flush();
    return { hiddenRow, household, mine, otherRow };
  }

  /** One chat turn whose model asks for every call at once, through the real route and stream. */
  async function chat(household: Household, calls: readonly Call[]): Promise<Outcome[]> {
    const usage = { inputTokens: { cacheRead: undefined, cacheWrite: undefined, noCache: 1, total: 1 }, outputTokens: { reasoning: undefined, text: 1, total: 1 } };
    let step = 0;
    const model = new MockLanguageModelV4({
      doStream: () => {
        step += 1;
        return Promise.resolve({
          stream: simulateReadableStream({
            chunks: [
              { type: 'stream-start' as const, warnings: [] },
              ...(step === 1 ? calls : []).map((call, index) => ({ input: JSON.stringify(call.input), toolCallId: String(index), toolName: call.name, type: 'tool-call' as const })),
              { finishReason: { raw: undefined, unified: step === 1 ? 'tool-calls' as const : 'stop' as const }, type: 'finish' as const, usage },
            ],
          }),
        });
      },
    });
    chatModel.resolve.mockReturnValue({ model, modelName: 'test', provider: 'openai-compatible' });

    const response = await assistant.as(household.appuser).post('/v1/assistant/chat').send({ messages: [{ content: 'Hello', role: 'user' }] });
    expect(response.status).toBe(200);
    const parts = response.text.split('\n').filter((line) => line.startsWith('data: {')).map((line) => JSON.parse(line.slice(6)) as { errorText?: string; output?: { data: Record<string, unknown> }; toolCallId?: string; type: string });
    return calls.map((_, index) => {
      const part = parts.find((candidate) => candidate.toolCallId === String(index) && candidate.type.startsWith('tool-output-'));
      return part?.type === 'tool-output-available' && part.output ? part.output.data : { failed: part?.errorText ?? 'no output' };
    });
  }

  /** One MCP request carrying every call as a JSON-RPC batch, through the real route. */
  async function mcp(household: Household, calls: readonly Call[]): Promise<Outcome[]> {
    const { token } = await createApiToken({ appuser: household.appuser, expiresInDays: 30, name: 'AI client', scopes: ['mcp:read', 'mcp:propose'], tenant: household.tenant }, db.em());
    const app = express();
    app.use((_req, _res, next) => {
      RequestContext.create(db.orm.em, next);
    });
    app.use(express.json(), express.Router().use('/v1/mcp', mcpRoutes), errorHandler);
    const response = await request(app).post('/v1/mcp').set('Accept', 'application/json, text/event-stream').set('Authorization', `Bearer ${token}`)
      .send(calls.map((call, id) => ({ id, jsonrpc: '2.0', method: 'tools/call', params: { arguments: call.input, name: call.name } })));
    expect(response.status).toBe(200);
    // A batch of one is answered with one object.
    const answers = [response.body].flat() as { id: number; result: { content: { text: string }[]; isError?: boolean; structuredContent: Record<string, unknown> } }[];
    return calls.map((_, id) => {
      const result = answers.find((answer) => answer.id === id)?.result;
      return !result || result.isError ? { failed: result?.content[0]?.text ?? 'no answer' } : result.structuredContent;
    });
  }

  const failures = (outcomes: readonly Outcome[], calls: readonly Call[]) => outcomes.flatMap((outcome, index) => ('failed' in outcome ? [calls[index]?.name] : []));
  const review = (transactionKey: number): Call => ({ input: { transactionIds: [transactionKey] }, name: 'propose_mark_transactions_reviewed' });
  const note = (transactionKey: number): Call => ({ input: { note: 'Split with Alex', transactionId: transactionKey }, name: 'propose_update_transaction_note' });
  const names = (calls: readonly Call[]) => calls.map((call) => call.name);

  describe.each([{ name: 'the assistant', turn: chat }, { name: 'an MCP batch', turn: mcp }])('through $name', ({ turn }) => {
    describe.each(['open', 'committed'] as const)('while its transaction is %s', (at) => {
      it('answers every read beside a proposal', async () => {
        const { household, mine } = await seed();
        const calls = [review(mine.transactionKey), ...READS];
        const { ranBeside } = overlap.start(AssistantProposal, at, names(READS));

        const outcomes = await turn(household, calls);

        expect(failures(outcomes, calls)).toEqual([]);
        expect(ranBeside()).toBe(true);
        expect(outcomes[0]).toMatchObject({ proposal: { status: 'pending' }, status: 'proposed' });
        expect(await db.em().count(AssistantProposal, {})).toBe(1);
        expect((await db.em().find(AssistantAuditLog, { toolName: { $ne: null } })).map((entry) => entry.toolName).sort()).toEqual(names(calls).sort());
      }, 30_000);

      it('drafts two proposals side by side', async () => {
        const { household, mine } = await seed();
        const calls = [review(mine.transactionKey), note(mine.transactionKey)];
        const { ranBeside } = overlap.start(AssistantProposal, at, ['propose_update_transaction_note']);

        const outcomes = await turn(household, calls);

        expect(ranBeside()).toBe(true);
        expect(outcomes).toEqual([expect.objectContaining({ status: 'proposed' }), expect.objectContaining({ status: 'proposed' })]);
        expect(await db.em().count(AssistantProposal, {})).toBe(2);
      }, 30_000);

      it('answers a proposal and reads beside an audit entry', async () => {
        const { household, mine } = await seed();
        const beside = [review(mine.transactionKey), ...READS.slice(1)];
        const calls = [...READS.slice(0, 1), ...beside];
        const { ranBeside } = overlap.start(AssistantAuditLog, at, names(beside));

        const outcomes = await turn(household, calls);

        expect(failures(outcomes, calls)).toEqual([]);
        expect(ranBeside()).toBe(true);
        expect(await db.em().count(AssistantProposal, {})).toBe(1);
      }, 30_000);
    });

    it('keeps another household\'s and a hidden account\'s transactions out of reach', async () => {
      const { hiddenRow, household, mine, otherRow } = await seed();
      const calls = [review(mine.transactionKey), note(hiddenRow.transactionKey), ...READS];
      const { writer } = overlap.start(AssistantProposal, 'committed', names(calls.slice(1)));

      const outcomes = await turn(household, calls);
      const [proposed, hidden] = outcomes;
      const answerOf = (name: AiToolName) => outcomes[calls.findIndex((call) => call.name === name)];
      const [foreign] = await turn(household, [note(otherRow.transactionKey)]);

      expect(proposed).toMatchObject({ status: 'proposed' });
      const refused = { reason: 'transaction_unavailable', status: 'refused' };
      expect([hidden, foreign]).toEqual([refused, refused]);
      expect((answerOf('list_accounts') as { accounts: { name: string }[] }).accounts.map((account) => account.name)).toEqual(['Current account']);
      expect((answerOf('search_transactions') as { transactions: { id: number }[] }).transactions.map((row) => row.id)).toEqual([mine.transactionKey]);
      expect(await db.em().count(AssistantProposal, {})).toBe(1);
      // The proposal service also checks access itself, so its answers alone would not show a write
      // whose EntityManager lost the member's view: read through that one too.
      const seen = await writer()?.find(Transaction, { transactionKey: [mine.transactionKey, hiddenRow.transactionKey, otherRow.transactionKey] });
      expect(seen?.map((row) => row.transactionKey)).toEqual([mine.transactionKey]);
    }, 30_000);
  });
});
