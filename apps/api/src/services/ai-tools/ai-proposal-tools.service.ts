import { z } from 'zod';

import { DI } from '@app/app';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AssistantProposalKind, AssistantProposalSource, type AssistantProposalStatus } from '@entity/AssistantProposal';
import {
  categorizeTransactionsPayloadSchema,
  markTransactionsReviewedPayloadSchema,
  PROPOSAL_NOTE_MAX_LENGTH,
  PROPOSAL_TRANSACTION_LIMIT,
  type ProposalPayload,
  transactionIdsOf,
  updateTransactionNotePayloadSchema,
} from '@service/assistant-proposal/assistant-proposal-payload';
import { type AssistantProposalChangeDto, createProposal, type CreateProposalResult } from '@service/assistant-proposal/assistant-proposal.service';

import type { AiToolContext, AiToolDefinition, AiToolName, AiToolResult } from './ai-tool-types';
import { loadAiToolViewer } from './ai-tool-viewer';

/**
 * What a `propose_*` tool answers a caller that may not read the household's transactions (an MCP
 * credential with `mcp:propose` but not `mcp:read`): the proposal's id, status and expiry, and a
 * summary built from the request alone. No description, date, current or new value, note or
 * category name; the person sees the full preview when they review it in the app.
 */
export interface ProposalReceipt {
  changeCount: number;
  expiresAt: string;
  field: AssistantProposalChangeDto['field'];
  id: number;
  status: AssistantProposalStatus;
  summary: string;
}

export type ProposeToolResult = CreateProposalResult | { proposal: ProposalReceipt; status: 'proposed' };

const NOT_APPLIED = 'Nothing changes until the person applies it in WonderMoney; you cannot apply it yourself. Tell them a proposal is waiting for their confirmation, never that the change was made.';

/*
 * The tool input schemas stay plain (no transforms) so the MCP SDK can describe them as JSON
 * Schema; the payload schemas then normalise the input (de-duplicated ids, a trimmed note).
 */
const transactionIdsInput = z
  .array(z.number().int().positive())
  .min(1)
  .max(PROPOSAL_TRANSACTION_LIMIT)
  .describe(`Transaction ids from search_transactions, at most ${PROPOSAL_TRANSACTION_LIMIT}.`);

function defineProposalTool<S extends z.ZodObject<z.ZodRawShape>>(
  name: AiToolName,
  description: string,
  inputSchema: S,
  toPayload: (input: z.infer<S>) => ProposalPayload,
): AiToolDefinition<z.infer<S>, ProposeToolResult> {
  return {
    description,
    execute: async (input, context) => propose(context, toPayload(input)),
    inputSchema,
    name,
  };
}

async function propose(context: AiToolContext, payload: ProposalPayload): Promise<AiToolResult<ProposeToolResult>> {
  const viewer = await loadAiToolViewer(context);
  if (!viewer) {
    return { data: { reason: 'transaction_unavailable', status: 'refused' }, dataUsed: { granularity: 'proposal', recordCount: 0, source: 'database' } };
  }
  const origin = context.origin?.source === 'mcp'
    ? { apiTokenKey: context.origin.apiTokenKey, source: AssistantProposalSource.MCP }
    : { source: AssistantProposalSource.ASSISTANT };
  // A flush keeps its transaction on the EntityManager it runs on, and the tool calls of one turn
  // run at once on the request's: a write there fails the reads beside it. So the proposal gets an
  // EntityManager of its own, which sees only what this member sees.
  const em = DI.em.fork();
  setTenantContext(em, { appuserKey: viewer.appuser.appuserKey, tenantKey: viewer.tenant.tenantKey });
  const data = await createProposal(em, viewer, origin, payload);
  const dataUsed = { granularity: 'proposal', recordCount: data.status === 'proposed' ? data.proposal.changes.length : 0, source: 'database' as const };
  // Only an MCP credential that may also read transactions sees the preview.
  const withPreview = context.origin?.source !== 'mcp' || context.origin.canRead;
  if (data.status !== 'proposed' || withPreview) return { data, dataUsed };
  return { data: { proposal: receiptOf(payload, data.proposal), status: 'proposed' }, dataUsed };
}

function receiptOf(parsed: ProposalPayload, proposal: { expiresAt: string; id: number; status: AssistantProposalStatus }): ProposalReceipt {
  const changeCount = transactionIdsOf(parsed).length;
  const transactions = `${changeCount} ${changeCount === 1 ? 'transaction' : 'transactions'}`;
  const base = { changeCount, expiresAt: proposal.expiresAt, id: proposal.id, status: proposal.status };
  switch (parsed.kind) {
    case AssistantProposalKind.CATEGORIZE_TRANSACTIONS:
      return { ...base, field: 'category', summary: `Change the category of ${transactions}` };
    case AssistantProposalKind.MARK_TRANSACTIONS_REVIEWED:
      return { ...base, field: 'reviewed', summary: `Mark ${transactions} as reviewed` };
    case AssistantProposalKind.UPDATE_TRANSACTION_NOTE:
      return { ...base, field: 'note', summary: `${parsed.payload.note === null ? 'Clear' : 'Set'} the note on ${transactions}` };
  }
}

/**
 * The `propose_*` tools: each drafts one `AssistantProposal` for the caller to confirm, after
 * checking that every transaction (and the category) is one they can see and use. They never
 * write a transaction, a category link or an audit row; applying is the person's own step in the
 * app (`POST /v1/assistant/proposals/:id/apply`), which no API token or MCP client can take.
 */
export const AI_PROPOSAL_TOOL_DEFINITIONS: readonly AiToolDefinition<never>[] = [
  defineProposalTool(
    'propose_categorize_transactions',
    `Propose putting one category on up to ${PROPOSAL_TRANSACTION_LIMIT} transactions. Use ids from search_transactions and a category id from list_categories. Returns the proposal id, a summary and, when you may also read transactions, a before/after preview. ${NOT_APPLIED}`,
    z.object({
      categoryId: z.number().int().positive().describe('The category id, from list_categories.'),
      transactionIds: transactionIdsInput,
    }),
    (input) => ({ kind: AssistantProposalKind.CATEGORIZE_TRANSACTIONS, payload: categorizeTransactionsPayloadSchema.parse(input) }),
  ),
  defineProposalTool(
    'propose_mark_transactions_reviewed',
    `Propose marking up to ${PROPOSAL_TRANSACTION_LIMIT} transactions as reviewed. Use ids from search_transactions. Returns the proposal id, a summary and, when you may also read transactions, a preview. ${NOT_APPLIED}`,
    z.object({ transactionIds: transactionIdsInput }),
    (input) => ({ kind: AssistantProposalKind.MARK_TRANSACTIONS_REVIEWED, payload: markTransactionsReviewedPayloadSchema.parse(input) }),
  ),
  defineProposalTool(
    'propose_update_transaction_note',
    `Propose setting the note on one transaction (an empty note clears it). Use an id from search_transactions. Returns the proposal id, a summary and, when you may also read transactions, a before/after preview. ${NOT_APPLIED}`,
    z.object({
      note: z.string().max(PROPOSAL_NOTE_MAX_LENGTH).describe(`The new note, at most ${PROPOSAL_NOTE_MAX_LENGTH} characters. Empty clears it.`),
      transactionId: z.number().int().positive().describe('The transaction id, from search_transactions.'),
    }),
    (input) => ({ kind: AssistantProposalKind.UPDATE_TRANSACTION_NOTE, payload: updateTransactionNotePayloadSchema.parse(input) }),
  ),
];

export const AI_PROPOSAL_TOOL_NAMES = AI_PROPOSAL_TOOL_DEFINITIONS.map((definition) => definition.name);
