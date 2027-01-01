import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import type { EntityManager as AnyEntityManager } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';

import { scrubDatabaseError } from '@utils/database-error';
import { RequestInProgressError } from '@utils/errors';

/**
 * Request keys (`Idempotency-Key`): a save sent twice with one key adds one thing
 * (`middleware/request-key.ts` puts them on a route; the table is `keyed_request`).
 *
 * 1. {@link claimRequestKey} takes the key in a statement of its own, before the change starts.
 * 2. {@link saveAnswer} writes the answer as the last statement of the transaction that saves the
 *    change: both are there or neither is. It fails, and undoes the change, when the claim was lost.
 * 3. {@link releaseRequestKey} gives the key back when the request was refused or failed.
 *
 * A process that dies before 2 leaves a claim with no change behind it; another attempt takes it over
 * once `claimed_until` has passed. An attempt that was only slow finds its claim gone at 2, so two
 * attempts can never both save.
 *
 * Every time is the database's, so replicas whose clocks differ agree.
 */

/** How long an answer is kept for a request sent again. The daily purge deletes the row after that. */
export const REQUEST_KEY_HOURS = 24;
/** How long an attempt may hold a key before another may take it over. Far longer than a save takes. */
const CLAIM_SECONDS = 60;
/** How long a request waits for one with the same key, looking again each time with a short query. */
const WAIT_MS = 10_000;
const FIRST_LOOK_MS = 50;
const LONGEST_LOOK_MS = 400;

export type ClaimResult =
  | { answer: RequestAnswer; fingerprint: string; status: 'answered' }
  | { claim: RequestClaim; status: 'claimed' };

export interface KeyedRequestId {
  appuserKey: number;
  /** The route and the body: what the answer belongs to ({@link fingerprintOf}). */
  fingerprint: string;
  key: string;
  tenantKey: number;
}

export interface RequestAnswer {
  /** The JSON as sent, or null for an answer that is only a status. */
  body: null | string;
  status: number;
}

export interface RequestClaim {
  claim: string;
  fingerprint: string;
  keyedRequestKey: number;
}

/**
 * {@link saveAnswer} for the request at hand, as the middleware hands it to a service that commits the
 * change itself: the last thing the service does in the transaction `em` is in.
 */
export type SaveAnswer = (em: AnyEntityManager) => Promise<void>;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function fingerprintOf(request: { body: unknown; method: string; path: string }): string {
  return sha256(`${request.method} ${request.path.replace(/\/+$/, '')}\n${orderedJson(request.body)}`);
}

/** JSON with its keys in order, so the same body written in another order is the same request. */
function orderedJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => nested && typeof nested === 'object' && !Array.isArray(nested)
    ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : 1)))
    : nested);
}

/**
 * Takes the key for a new attempt, or answers what the first request with it was answered. While
 * another attempt works it waits, without a connection or a lock between two looks, and throws
 * {@link RequestInProgressError} when that one is still not done.
 */
export async function claimRequestKey(em: EntityManager, request: KeyedRequestId, options: { claimSeconds?: number; waitMs?: number } = {}): Promise<ClaimResult> {
  const owner = [request.appuserKey, request.tenantKey, sha256(request.key)];
  const claim = randomUUID();
  const deadline = Date.now() + (options.waitMs ?? WAIT_MS);
  let look = FIRST_LOOK_MS;
  let free = true;
  for (;;) {
    if (free) {
      const [taken]: { keyed_request_key: number }[] = await em.execute(
        `insert into keyed_request as k (appuser_key, tenant_key, key_hash, claim, claimed_until, created_at, expires_at)
         values (?, ?, ?, ?, now() + make_interval(secs => ?), now(), now() + make_interval(hours => ?))
         on conflict (appuser_key, tenant_key, key_hash) do update
           set claim = excluded.claim, claimed_until = excluded.claimed_until, created_at = excluded.created_at, expires_at = excluded.expires_at,
               answer_status = null, answer_body = null, fingerprint = null
           where k.expires_at <= now() or (k.answer_status is null and k.claimed_until <= now())
         returning k.keyed_request_key`,
        [...owner, claim, options.claimSeconds ?? CLAIM_SECONDS, REQUEST_KEY_HOURS],
      );
      if (taken) return { claim: { claim, fingerprint: request.fingerprint, keyedRequestKey: taken.keyed_request_key }, status: 'claimed' };
    }
    const [row]: { answer_body: null | string; answer_status: null | number; fingerprint: null | string; free: boolean }[] = await em.execute(
      `select answer_body, answer_status, fingerprint, expires_at <= now() or (answer_status is null and claimed_until <= now()) as free
         from keyed_request where appuser_key = ? and tenant_key = ? and key_hash = ?`,
      owner,
    );
    // Gone: the first request was refused or failed, and this one is the next attempt.
    free = row?.free ?? true;
    if (row && !free && row.answer_status !== null) {
      return { answer: { body: row.answer_body, status: row.answer_status }, fingerprint: row.fingerprint ?? '', status: 'answered' };
    }
    if (Date.now() >= deadline) throw new RequestInProgressError();
    if (!free) {
      await sleep(look);
      look = Math.min(look * 2, LONGEST_LOOK_MS);
    }
  }
}

/**
 * Saves the answer with the change: the last statement of the transaction `em` is in, so that no other
 * lock is waited for while the key's row is held (`transaction-lock.ts`). Every other writer of a live
 * row keeps to that too: claiming, giving back and the daily purge lock nothing else, and an account
 * deletion, which holds the household's rows by then, deletes the person's keys last.
 */
export async function saveAnswer(em: AnyEntityManager, claim: RequestClaim, answer: RequestAnswer): Promise<void> {
  let saved: unknown[];
  try {
    saved = await em.getConnection().execute(
      `update keyed_request set answer_status = ?, answer_body = ?, fingerprint = ?, expires_at = now() + make_interval(hours => ?)
        where keyed_request_key = ? and claim = ? and answer_status is null returning keyed_request_key`,
      [answer.status, answer.body, claim.fingerprint, REQUEST_KEY_HOURS, claim.keyedRequestKey, claim.claim], 'all', em.getTransactionContext(),
    );
  } catch (error) { // no-excuse-ok: catch -- rethrown without its text, which could quote the answer
    throw scrubDatabaseError(error);
  }
  // Another attempt took the key over while this one worked: that one's change stands, not this one's.
  if (saved.length === 0) throw new RequestInProgressError();
}

/** Gives the key back after a refused or failed request, unless its change was saved after all. */
export async function releaseRequestKey(em: EntityManager, claim: RequestClaim): Promise<void> {
  await em.execute('delete from keyed_request where keyed_request_key = ? and claim = ? and answer_status is null', [claim.keyedRequestKey, claim.claim], 'run');
}
