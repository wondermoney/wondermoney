import { buildSentryOptions } from '@service/sentry-options';

import { createHash } from 'node:crypto';

import * as Sentry from '@sentry/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { tenantHttp, useRequestContextEm } from '@app/__tests__/__helpers__/tenant-http';
import { Onboarding } from '@entity/Onboarding';
import accountRoutes from '@route/account';
import goalRoutes from '@route/goal';
import userRoutes from '@route/user';
import { scrubConsole } from '@service/scrub-console';
import { ERROR } from '@utils/constants';
import logger from '@utils/logger';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));
vi.mock('@service/auth/better-auth', async () => (await import('@app/__tests__/__helpers__/auth-session-double')).mockAuthSession());

// The app's own Sentry options and logger, real routes, a real database, and no network. Everything
// the process would send to Sentry (events, logs, spans, breadcrumbs) or print is collected here.
const printed: string[] = [];
const envelopes: { payload: unknown; type: unknown }[] = [];
const AMOUNT = 4273.91;
const NOTES = "Dinner at Luigi's\n    at payBack (ledger.js:12:3)";
const MERCHANT = 'Corner Shop';
/** Any value of the row, and the query that carried them. The amount is whole: a timestamp can hold some of its digits. */
const ROW = /(?<!\d)4273\.91|Luigi|payBack|Corner Shop|Failing row|insert into/u;

const sent = (type: string) => envelopes.filter((envelope) => envelope.type === type).map(({ payload }) => payload);
const events = () => sent('event') as Sentry.ErrorEvent[];
async function everything() {
  await Sentry.flush(2_000);
  return { log: printed.join('\n'), sentry: JSON.stringify(envelopes) };
}

describe('a write the database refuses', () => {
  const db = useTestDatabase();
  useRequestContextEm(db);
  const account = tenantHttp('/v1/account', accountRoutes);
  const goals = tenantHttp('/v1/goals', goalRoutes);
  const user = tenantHttp('/v1/user', userRoutes);
  let restoreConsole: () => void;

  beforeAll(() => {
    // pino writes to stdout itself, or through `process.stdout`, depending on the destination.
    const stream = (logger as unknown as Record<symbol, { write: (line: string) => unknown }>)[
      Object.getOwnPropertySymbols(Object.getPrototypeOf(logger) as object).concat(Object.getOwnPropertySymbols(logger)).find((symbol) => symbol.description === 'pino.stream')!
    ]!;
    vi.spyOn(stream, 'write').mockImplementation((line) => { printed.push(line); return true; });
    for (const level of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { printed.push(args.map((arg) => (arg instanceof Error ? `${arg.stack}${JSON.stringify(arg)}` : String(arg))).join(' ')); });
    }
    Sentry.init({
      ...buildSentryOptions(),
      dsn: 'https://public@o0.ingest.sentry.io/0',
      enabled: true,
      tracesSampler: undefined,
      tracesSampleRate: 1,
      transport: () => ({
        flush: () => Promise.resolve(true),
        send: (envelope) => {
          for (const [header, payload] of envelope[1]) envelopes.push({ payload, type: header.type });
          return Promise.resolve({});
        },
      }),
    });
    restoreConsole = scrubConsole();
  });
  afterAll(async () => {
    restoreConsole();
    await Sentry.close(2_000);
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    printed.length = 0;
    envelopes.length = 0;
  });
  afterEach(async () => {
    await db.em().execute('alter table "transaction" drop constraint if exists transaction_refused_check');
    await db.em().execute('alter table "appuser_onboarding" drop constraint if exists appuser_onboarding_refused_check');
    await db.em().execute('drop trigger if exists keyed_request_refused on keyed_request');
  });

  async function refusedTransaction() {
    const em = db.em();
    const { account: { accountKey }, appuser, currency, types } = await seedHousehold(em);
    await em.execute('alter table "transaction" add constraint transaction_refused_check check (settlement_amount is null)');
    return account.as(appuser).post(`/v1/account/${accountKey}/transaction`)
      .send({ notes: NOTES, settlementAmount: AMOUNT, settlementCurrencyId: currency.currencyKey, transactionDate: '2026-06-10', transactionMerchantName: MERCHANT, transactionTypeId: types.cardPayment.transactionTypeKey });
  }

  /** The error the database answers that write with, as the ORM throws it. */
  async function refusedWrite() {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    const note = `${AMOUNT} ${MERCHANT} ${NOTES}`;
    const error: unknown = await em.execute('update appuser set first_name = ?, appuser_key = null where appuser_key = ?', [note, appuser.appuserKey]).catch((refused: unknown) => refused);
    // The premise: what the ORM throws does quote the row.
    expect(`${String(error)} ${JSON.stringify(error)}`).toMatch(ROW);
    return error as Error;
  }

  it('answers as before and reports the reason and the place, never the row', async () => {
    const response = await refusedTransaction();

    expect({ body: response.body as unknown, status: response.status }).toEqual({ body: { code: 'internal_error', message: ERROR.SERVER }, status: 500 });
    const { log, sentry } = await everything();
    for (const report of [log, sentry]) {
      expect(report).not.toMatch(ROW);
      expect(report).toContain('code 23514, table transaction, constraint transaction_refused_check');
      expect(report).toContain('ChangeSetPersister.persistNewEntity');
      // Past the ORM's own calls, the function of ours that saved.
      expect(report).toContain('controller/account/transactions.ts');
      expect(report).toMatch(/\/v1\/account\/\d+\/transaction/u);
    }
    expect(events()).toHaveLength(1);
    expect(events()[0]?.exception?.values?.[0]?.stacktrace?.frames?.at(-1)?.filename).not.toMatch(/database-error|error-handler/u);
  });

  it('words a failure the controller wraps without the query', async () => {
    const em = db.em();
    const { appuser } = await seedHousehold(em);
    const step = new Onboarding();
    step.description = 'Account tour';
    step.step = 2;
    await em.persist(step).flush();
    await em.execute('alter table "appuser_onboarding" add constraint appuser_onboarding_refused_check check (false)');

    const response = await user.as(appuser).post(`/v1/user/${appuser.externalUserId}/onboarding/2/complete`);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toMatch(ROW);
    const { log, sentry } = await everything();
    for (const report of [log, sentry]) {
      expect(report).not.toMatch(ROW);
      expect(report).toContain('code 23514, table appuser_onboarding, constraint appuser_onboarding_refused_check');
      expect(report).toContain('completeOnboardingStep');
    }
  });

  it.each([
    ['the key cannot be taken', 'insert', 'goal', 500],
    ['a goal\'s answer cannot be kept', 'update', 'goal', 500],
    ['a transaction\'s answer cannot be kept', 'update', 'transaction', 500],
    ['the key of a refused request cannot be given back', 'delete', 'refused goal', 400],
  ])('reports a request with a key without the key, the request or its answer: %s', async (_, event, what, status) => {
    const em = db.em();
    const { account: { accountKey }, appuser, currency, types } = await seedHousehold(em);
    // Quotes the whole row, as Postgres does for a check: the hash of the key and, for an update, the answer.
    await em.execute(`create or replace function keyed_request_refused() returns trigger language plpgsql as $$ begin
      raise exception 'Failing row: %', case when tg_op = 'DELETE' then old::text else new::text end using errcode = '23514', detail = case when tg_op = 'DELETE' then old::text else new::text end; end $$`);
    await em.execute(`create trigger keyed_request_refused before ${event} on keyed_request for each row execute function keyed_request_refused()`);
    const key = 'one-saved-form-key';
    const sending = what === 'transaction'
      ? account.as(appuser).post(`/v1/account/${accountKey}/transaction`).set('Idempotency-Key', key)
        .send({ notes: NOTES, settlementAmount: AMOUNT, settlementCurrencyId: currency.currencyKey, transactionDate: '2026-06-10', transactionMerchantName: MERCHANT, transactionTypeId: types.cardPayment.transactionTypeKey })
      : goals.as(appuser).post('/v1/goals').set('Idempotency-Key', key).send({ name: NOTES, targetAmount: what === 'goal' ? AMOUNT : undefined });

    expect((await sending).status).toBe(status);
    const { log, sentry } = await everything();
    expect(log).toContain('code 23514');
    for (const report of [log, sentry]) {
      // Not `ROW`: Sentry quotes our own source around a frame, and with it the query, never its values.
      expect(report).not.toMatch(/4273|Luigi|payBack|Corner Shop|Failing row/u);
      for (const secret of [key, createHash('sha256').update(key).digest('hex')]) expect(report).not.toContain(secret);
      // In quotes, as the kept answer has them: our own source around a frame names these fields too.
      expect(report).not.toMatch(/"(?:possibleDuplicate|goalKey)\\*"/u);
    }
  });

  it('sends the span of a refused query without the words of the database', async () => {
    const refused = await refusedWrite();
    // As the query instrumentations do. Words of Sentry's own stay.
    Sentry.startSpan({ name: 'query' }, (span) => { span.setStatus({ code: 2, message: refused.message }); });
    Sentry.startSpan({ name: 'request' }, (span) => { span.setStatus({ code: 2, message: 'not_found' }); });

    const { sentry } = await everything();
    expect(sentry).not.toMatch(ROW);
    expect(sentry).toContain('internal_error');
    expect(sentry).toContain('not_found');
  });

  it('still sends an error that cannot be read, in fixed words', async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const refused = await refusedWrite();
    Sentry.captureException(Object.assign(new Error(refused.message), { held: proxy }));

    const { sentry } = await everything();
    expect(events()[0]?.exception?.values?.[0]?.value).toBe('An error that could not be described');
    expect(sentry).not.toMatch(ROW);
  });

  describe('reported another way', () => {
    it.each<[string, (error: Error) => void]>([
      ['captured as it is', (error) => { Sentry.captureException(error); }],
      ['captured as the cause of another error', (error) => { Sentry.captureException(new Error(`Could not save: ${error.message}`, { cause: error })); }],
      ['captured among several', (error) => { Sentry.captureException(new AggregateError([new Error('first'), error], 'Several failed')); }],
      ['printed by a library', (error) => { console.error('# SERVER_ERROR: ', error); }],
      ['captured as a plain object', (error) => { Sentry.captureException({ ...(error as object), message: error.message, queue: 'sync', stack: error.stack }); }],
      ['attached to another event', (error) => { Sentry.captureException(error, { extra: { error, job: { error } } }); }],
    ])('%s, reaches Sentry without the row', async (_, report) => {
      report(await refusedWrite());

      const { log, sentry } = await everything();
      expect(log + sentry).not.toMatch(ROW);
      expect(sentry).toContain('code 23502');
      expect(sentry).toContain('refusedWrite');
      expect(events()).toHaveLength(1);
      // Failures that share the ORM's frames are told apart by their reason.
      expect(events()[0]?.fingerprint).toEqual(['{{ default }}', expect.stringContaining('code 23502, table appuser')]);
    });

    it.each<[string, (error: Error) => void]>([
      ['under `error`', (error) => { logger.error({ error }, 'Failed'); }],
      ['under another key', (error) => { logger.warn({ shutdownCause: error }, 'Failed'); }],
      ['on its own', (error) => { logger.error(error); }],
      // pg-boss emits this shape, and both of its listeners log it under `error`.
      ['as the plain copy pg-boss emits', (error) => { logger.error({ error: { ...(error as object), message: error.message, queue: 'sync', stack: error.stack, worker: 'a' } }, 'pg-boss worker error'); }],
      ['below another field', (error) => { logger.error({ ctx: { error } }, 'Failed'); }],
      ['as the cause of another error', (error) => { logger.error({ err: new Error(`Could not save: ${error.message}`, { cause: error }) }, 'Failed'); }],
    ])('logged %s, is written without the row', async (_, write) => {
      write(await refusedWrite());

      const { log, sentry } = await everything();
      expect(log + sentry).not.toMatch(ROW);
      expect(log).toContain('code 23502');
      expect(sentry).toContain('code 23502');
    });
  });
});
