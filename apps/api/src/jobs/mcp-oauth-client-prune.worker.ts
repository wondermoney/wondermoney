import type { EntityManager } from '@mikro-orm/postgresql';
import type { Job } from 'pg-boss';
import type { Logger } from 'pino';

import { DI } from '@app/database/di';
import { MCP_OAUTH_CLIENT_PRUNE_QUEUE } from '@app/jobs/mcp-oauth-client-prune.queue';
import { pruneUnusedMcpOAuthClients } from '@service/mcp/mcp-oauth-client-prune.service';
import { isMcpOAuthEnabled } from '@service/mcp/mcp-oauth-config';
import logger from '@utils/logger';

interface McpOAuthClientPruneDeps {
  em?: EntityManager;
  /** Whether OAuth for the MCP server is on (`mcpOAuthResourceIfEnabled`, the switch every OAuth surface reads). */
  isEnabled?: () => boolean;
  /** The most clients one batch handles (`MCP_OAUTH_CLIENT_PRUNE_LIMIT`). */
  limit?: number;
  /** The most batches one run takes (`MCP_OAUTH_CLIENT_PRUNE_MAX_BATCHES`). */
  maxBatches?: number;
  /** The clock the run's time budget is read from, in milliseconds. */
  logger?: Pick<Logger, 'info' | 'warn'>;
  monotonicNow?: () => number;
  now?: () => Date;
}

/**
 * The most batches of `MCP_OAUTH_CLIENT_PRUNE_LIMIT` clients one run takes: a run goes on until no
 * unused client is left, up to 50,000 clients or `MCP_OAUTH_CLIENT_PRUNE_RUN_BUDGET_MS`.
 */
export const MCP_OAUTH_CLIENT_PRUNE_MAX_BATCHES = 50;

/**
 * How long a run keeps starting batches: well within the queue's 30-minute expiry
 * (`ensureMcpOAuthClientPruneQueue`), so the batch under way when it runs out still finishes.
 */
export const MCP_OAUTH_CLIENT_PRUNE_RUN_BUDGET_MS = 15 * 60 * 1000;

/**
 * Remove the OAuth clients that registered for the MCP server and went unused for seven days
 * (`pruneUnusedMcpOAuthClients`). Does nothing while OAuth for the MCP server is off: nothing can
 * register then, and a client left from before stays until the switch is on again, as do the
 * grants Settings still lists. Logs counts only, never a client's name or redirects (both are
 * whatever an unauthenticated registration sent). A run removes clients in batches of `limit`,
 * each one the clients unused longest, and goes on to the next batch while more are left, so a
 * flood of registrations or metadata-document clients is cleared in one run rather than 1,000 a
 * day. It stops after `maxBatches` or once `MCP_OAUTH_CLIENT_PRUNE_RUN_BUDGET_MS` has passed, and
 * logs when it leaves clients for the next day's run. (A run does not send itself again for the
 * rest: the queue is `exclusive` and the job carries the schedule's singleton key, so pg-boss
 * would drop a copy sent while it runs.) A client that could not be removed ends the run and
 * fails the job, so pg-boss retries it; the ones already removed stay removed.
 */
export const handleMcpOAuthClientPruneJob = async (job: Job<Record<string, never>>, deps: McpOAuthClientPruneDeps = {}) => {
  const log = deps.logger ?? logger;
  const enabled = deps.isEnabled ?? (() => isMcpOAuthEnabled());
  if (!enabled()) {
    log.info({ jobId: job.id, queue: MCP_OAUTH_CLIENT_PRUNE_QUEUE }, 'MCP OAuth client prune skipped: OAuth for the MCP server is off');
    return { pruned: 0, skipped: true };
  }

  const em = deps.em ?? DI.em;
  const now = deps.now?.() ?? new Date();
  const clock = deps.monotonicNow ?? (() => performance.now());
  const maxBatches = deps.maxBatches ?? MCP_OAUTH_CLIENT_PRUNE_MAX_BATCHES;
  const startedAt = clock();
  const result = { batches: 0, failed: 0, gone: 0, kept: 0, more: true, pruned: 0 };
  while (result.more && result.failed === 0 && result.batches < maxBatches && clock() - startedAt < MCP_OAUTH_CLIENT_PRUNE_RUN_BUDGET_MS) {
    const batch = await pruneUnusedMcpOAuthClients(em, now, {
      limit: deps.limit,
      onError: (error) => {
        log.warn({ error, jobId: job.id, queue: MCP_OAUTH_CLIENT_PRUNE_QUEUE }, 'MCP OAuth client prune failed for a client');
      },
    });
    result.batches += 1;
    result.failed += batch.failed;
    result.gone += batch.gone;
    result.kept += batch.kept;
    result.pruned += batch.pruned;
    result.more = batch.more;
  }
  log.info({ jobId: job.id, ...result, queue: MCP_OAUTH_CLIENT_PRUNE_QUEUE }, 'MCP OAuth client prune finished');
  if (result.more) {
    log.info({ jobId: job.id, queue: MCP_OAUTH_CLIENT_PRUNE_QUEUE }, 'MCP OAuth client prune stopped at its per-run budget: the next run removes the rest');
  }
  if (result.failed > 0) throw new Error(`MCP OAuth client prune failed for ${result.failed} clients`);
  return { ...result, skipped: false };
};
