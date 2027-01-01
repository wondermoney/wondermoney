import { UniqueConstraintViolationException } from '@mikro-orm/core';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { scrubDatabaseError } from '@utils/database-error';
import { BadRequestError, FeatureDisabledError, InternalServerError, NotFoundError, UnauthorizedError } from '@utils/errors';

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
const log = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }));

vi.mock('@sentry/node', () => ({ captureException: sentry.captureException }));
vi.mock('@utils/logger', () => ({ default: log }));

const { errorHandler } = await import('../error-handler');

function appThrowing(err: unknown) {
  const app = express();
  app.get('/boom', () => {
    throw err;
  });
  app.use(errorHandler);
  return app;
}

beforeEach(() => {
  sentry.captureException.mockClear();
  log.error.mockClear();
  log.warn.mockClear();
});

describe('errorHandler', () => {
  it.each<[string, Error | undefined, number]>([
    ['a bad request', new BadRequestError('No Enable Banking credential configured'), 400],
    ['an unauthenticated request', new UnauthorizedError(), 401],
    ['a missing resource', new NotFoundError(), 404],
    ['a validation failure', z.object({ id: z.string() }).safeParse({}).error, 422],
    ['a feature this server has not configured', new FeatureDisabledError('Bank sync'), 501],
  ])('answers %s without an error log or a Sentry event', async (_name, err, status) => {
    const res = await request(appThrowing(err)).get('/boom');

    expect(res.status).toBe(status);
    expect(log.error).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a server error', new InternalServerError()],
    ['an unexpected throw', new Error('kaboom')],
  ])('logs %s at error level and reports it to Sentry', async (_name, err) => {
    const res = await request(appThrowing(err)).get('/boom');

    expect(res.status).toBe(500);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledWith(err, expect.anything());
  });

  it('answers the details a client words the error with', async () => {
    const res = await request(appThrowing(new BadRequestError('Too much', 'transaction_amount_above_original', { currency: 'EUR', max: '12.345' }))).get('/boom');

    expect(res.body).toEqual({ code: 'transaction_amount_above_original', details: { currency: 'EUR', max: '12.345' }, message: 'Too much' });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('12.345');
  });

  const uniqueViolation = () => Object.assign(new Error('duplicate key value violates unique constraint "tag_name_unique"'), { code: '23505', severity: 'ERROR' });

  it.each([
    ['wrapped by the ORM', () => new UniqueConstraintViolationException(uniqueViolation())],
    ['as the driver threw it', uniqueViolation],
    ['a service already scrubbed', () => scrubDatabaseError(new UniqueConstraintViolationException(uniqueViolation()))],
  ])('never answers with the text or code of a database error %s', async (_, makeError) => {
    const res = await request(appThrowing(makeError())).get('/boom');

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/duplicate|constraint|23505|tag_name/u);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('reports a database error by its reason, without the text that quotes the row', async () => {
    const refused = Object.assign(uniqueViolation(), { constraint: 'tag_name_unique', detail: 'Key (name)=(Holiday with Ana) already exists.' });
    await request(appThrowing(new UniqueConstraintViolationException(refused))).get('/boom');

    const reports = [sentry.captureException.mock.calls[0]?.[0], (log.error.mock.calls[0]?.[0] as { error: unknown }).error] as Error[];
    for (const report of reports) {
      expect(report.message).toBe('Database error: UniqueConstraintViolationException, code 23505, constraint tag_name_unique');
      expect(`${report.stack} ${JSON.stringify(report)}`).not.toContain('Ana');
    }
  });

  it.each([
    ['is not JSON', 'application/json', '{"amount":1,"note":Holiday with Ana}', 400, 'The request body is not valid JSON'],
    ['has an unknown charset', 'application/json; charset=ana', '{}', 415, 'Unsupported Media Type (charset.unsupported)'],
  ])('logs a body that %s without quoting the request', async (_, type, body, status, logged) => {
    const app = express();
    app.use(express.json());
    app.use(errorHandler);
    const res = await request(app).post('/boom').set('content-type', type).send(body);

    expect(res.status).toBe(status);
    expect(log.warn.mock.calls.at(-1)?.[1]).toBe(`POST /boom ${status}: ${logged}`);
    expect(JSON.stringify([log.warn.mock.calls, status === 400 ? res.body : null])).not.toMatch(/Ana|Holiday|amount/iu);
  });
});
