/**
 * Typed Express request/response doubles for controller tests.
 *
 * Replaces the `req as never` / `{ json } as never` pattern with a factory that
 * returns objects the controller types actually accept. Defaults match the
 * `Request`/`Response` shapes the controllers consume (json + status + sendStatus).
 */
import type { NextFunction, Request, Response } from 'express';
import { vi } from 'vitest';

import type { Appuser } from '@entity/Appuser';
import type { Tenant } from '@entity/Tenant';

export interface MockRequestOptions {
  body?: unknown;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  query?: Record<string, unknown>;
  tenant?: Partial<Tenant>;
  user?: Partial<Omit<Appuser, 'currencyKey'>> & { currencyKey?: Partial<Appuser['currencyKey']> };
}

export type MockResponseOptions = Partial<Pick<Response, 'json' | 'sendStatus' | 'status'>>;

export function mockNext(): NextFunction {
  return vi.fn();
}

export function mockReq(opts: MockRequestOptions = {}): Request {
  return {
    ...opts,
    body: opts.body ?? {},
    headers: opts.headers ?? {},
    params: opts.params ?? {},
    query: opts.query ?? {},
  } as unknown as Request;
}

export function mockRes(opts: MockResponseOptions = {}): Response {
  const response: Partial<Response> = {
    json: opts.json ?? vi.fn().mockReturnThis(),
    sendStatus: opts.sendStatus ?? vi.fn().mockReturnThis(),
    setHeader: vi.fn().mockReturnThis(),
    status: opts.status ?? vi.fn().mockReturnThis(),
  };
  return response as Response;
}
