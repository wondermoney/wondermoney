import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { withWorkAfterCommit } from '@app/database/after-commit';
import { DI } from '@app/database/di';
import { authedContext } from '@middleware/authed-context';
import { claimRequestKey, fingerprintOf, releaseRequestKey, type RequestAnswer, type RequestClaim, type SaveAnswer, saveAnswer } from '@service/request-key/request-key.service';
import { scrubDatabaseError } from '@utils/database-error';
import { BadRequestError, ERROR_CODE, UnprocessableEntityError } from '@utils/errors';
import logger from '@utils/logger';

/**
 * `savedOnce()` in front of a route's handler lets a client send `Idempotency-Key`: the same request
 * sent again with the same key, one after the other or at the same time, makes the change once and gets
 * the first answer. Without the header nothing here runs.
 *
 * Every route that adds something has it, or stands with its reason in
 * `src/__tests__/request-key-routes.http.test.ts`.
 *
 * The handler's transactions become savepoints of one transaction, and the answer it gives is held
 * back, saved as that transaction's last statement and sent after the commit. So a handler behind it
 * answers with `json` or `sendStatus`, does no work outside the database that a rollback would leave
 * behind, and leaves what must follow the commit to `afterCommit`. One that cannot run like that says
 * `savedBy: 'service'` and hands {@link answerSaver} to the service, which calls it at the end of the
 * transaction that saves the change.
 *
 * The router's sign-in, rate limit, household, demo and viewer checks run before this on every request,
 * so a repeat passes them too. What the handler itself checks about the things a request names goes in
 * `stillAllowed`.
 */
export interface SavedOnceOptions {
  /** How long the handler may take before another attempt may take the key over. */
  claimSeconds?: number;
  /** Answers a repeat by reading again, for an answer that shows more than the request changed. */
  repeatWith?: (req: Request, res: Response) => Promise<unknown>;
  savedBy?: 'service';
  /** Refuses a repeat from someone the handler would refuse now. */
  stillAllowed?: (req: Request) => Promise<void>;
}

const HEADER = 'idempotency-key';
const KEY_PATTERN = /^[\w-]{16,100}$/;

const middlewares = new WeakSet<RequestHandler>();
const serviceSaves = new WeakMap<Request, { claim: RequestClaim; used: boolean }>();

/** Whether a route's handlers include {@link savedOnce}. */
export const isSavedOnce = (handler: RequestHandler): boolean => middlewares.has(handler);

/** What a `savedBy: 'service'` handler gives its service, or undefined when the request has no key. */
export function answerSaver(req: Request, status: number, body?: unknown): SaveAnswer | undefined {
  const save = serviceSaves.get(req);
  if (!save) return undefined;
  return async (em) => {
    await em.flush();
    await saveAnswer(em, save.claim, { body: body === undefined ? null : JSON.stringify(body), status });
    save.used = true;
  };
}

export function savedOnce(options: SavedOnceOptions = {}): RequestHandler {
  const middleware = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const key = requestKey(req);
    if (key === undefined) {
      next();
      return;
    }
    const { appuserKey, tenantKey } = authedContext(req);
    // The query string is left out: on these routes it only says the reader's time zone.
    const fingerprint = fingerprintOf({ body: req.body, method: req.method, path: `${req.baseUrl}${req.path}` });
    const result = await claimRequestKey(DI.em, { appuserKey, fingerprint, key, tenantKey }, { claimSeconds: options.claimSeconds });
    if (result.status === 'answered') {
      if (result.fingerprint !== fingerprint) throw new UnprocessableEntityError('This Idempotency-Key was used for another request. Use a new key for a new change.', ERROR_CODE.REQUEST_KEY_REUSED);
      await options.stillAllowed?.(req);
      if (options.repeatWith) await options.repeatWith(req, res);
      else send(res, result.answer);
      return;
    }

    const { claim } = result;
    const held = holdAnswer(res);
    let answer: RequestAnswer;
    try {
      answer = options.savedBy === 'service'
        ? await saveThroughService(req, claim, () => held.answerOf(next))
        : await saveInOneTransaction(claim, () => held.answerOf(next), { keepBody: !options.repeatWith });
    } catch (error) { // no-excuse-ok: catch -- the key goes back, then the failure takes its usual way
      held.letGo();
      if (!(error instanceof RefusedAnswer)) {
        await giveBack(claim);
        throw error;
      }
      answer = error.answer;
    }
    held.letGo();
    // Before the answer, so that a corrected request sent straight after it finds the key free.
    if (isRefusal(answer)) await giveBack(claim);
    send(res, answer);
  };
  middlewares.add(middleware);
  return middleware;
}

/** Carries a refusal out of the transaction, which its throwing undoes. */
class RefusedAnswer extends Error {
  constructor(readonly answer: RequestAnswer) {
    super('The request was refused');
  }
}

const isRefusal = (answer: RequestAnswer) => answer.status >= 400;

async function giveBack(claim: RequestClaim): Promise<void> {
  try {
    await releaseRequestKey(DI.em, claim);
  } catch (error) { // no-excuse-ok: catch -- the claim runs out by itself; the request's own answer matters more
    logger.warn({ error: scrubDatabaseError(error) }, 'A request key could not be given back');
  }
}

async function saveInOneTransaction(claim: RequestClaim, handle: () => Promise<RequestAnswer>, { keepBody }: { keepBody: boolean }): Promise<RequestAnswer> {
  return withWorkAfterCommit(() => DI.em.transactional(async (em) => {
    const answer = await handle();
    if (isRefusal(answer)) throw new RefusedAnswer(answer);
    await em.flush();
    await saveAnswer(em, claim, keepBody ? answer : { ...answer, body: null });
    return answer;
  }));
}

async function saveThroughService(req: Request, claim: RequestClaim, handle: () => Promise<RequestAnswer>): Promise<RequestAnswer> {
  const save = { claim, used: false };
  serviceSaves.set(req, save);
  const answer = await handle();
  if (!isRefusal(answer) && !save.used) {
    // A branch of the service that forgot the key: a repeat would add a second one.
    logger.error({ path: req.route?.path as unknown }, 'A keyed request saved its change without its answer');
    await saveAnswer(DI.em, claim, answer);
  }
  return answer;
}

/**
 * Keeps the handler's answer, or the error handler's, from being sent until {@link send}. Nothing else
 * may answer: a file or a stream could not wait for the commit.
 */
function holdAnswer(res: Response) {
  // What another middleware may have put on this response, to put back; the class's own need nothing.
  const names = ['json', 'send', 'sendStatus'] as const;
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(res, name)] as const);
  return {
    answerOf: (next: NextFunction) => new Promise<RequestAnswer>((resolve) => {
      res.json = (body: unknown) => {
        resolve({ body: JSON.stringify(body), status: res.statusCode });
        return res;
      };
      res.sendStatus = (status: number) => {
        resolve({ body: null, status });
        return res;
      };
      res.send = () => { throw new Error('A request saved once answers with json or sendStatus'); };
      next();
    }),
    letGo: () => {
      for (const [name, descriptor] of before) {
        Reflect.deleteProperty(res, name);
        if (descriptor) Object.defineProperty(res, name, descriptor);
      }
    },
  };
}

function requestKey(req: Request): string | undefined {
  const value = req.headers[HEADER];
  if (value === undefined) return undefined;
  // A header sent twice arrives as one value with a comma, which the pattern refuses.
  if (typeof value !== 'string' || !KEY_PATTERN.test(value)) {
    throw new BadRequestError('Idempotency-Key must be 16 to 100 letters, digits, hyphens or underscores', ERROR_CODE.REQUEST_KEY_INVALID);
  }
  return value;
}

function send(res: Response, answer: RequestAnswer): void {
  if (answer.body === null) res.sendStatus(answer.status);
  else res.status(answer.status).type('json').send(answer.body);
}
