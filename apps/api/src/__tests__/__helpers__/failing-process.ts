/**
 * A process that ends on an error nobody caught, for `process-failure-reports.test.ts`: the app's own
 * Sentry options, logger and (for a rejection) shutdown, with what Sentry would send written to stdout.
 * Run with `exception`, `exceptions` (two of them), `rejection`, `plain` (an error that quotes nothing) or
 * `start` (the API without its port), and the row the error quotes.
 */
import { buildSentryOptions } from '@service/sentry-options';

import { NotNullConstraintViolationException } from '@mikro-orm/core';
import * as Sentry from '@sentry/node';

import { scrubConsole } from '@service/scrub-console';
import { setupGracefulShutdown } from '@utils/graceful-shutdown';
import logger from '@utils/logger';

Sentry.init({
  ...buildSentryOptions(),
  dsn: 'https://public@o0.ingest.sentry.io/0',
  enabled: true,
  transport: () => ({
    flush: () => Promise.resolve(true),
    send: (envelope) => {
      console.log(`SENT ${JSON.stringify(envelope[1])}`);
      return Promise.resolve({});
    },
  }),
});
scrubConsole();

const [kind, row] = process.argv.slice(2);

/** What the driver answers a refused row with. The row comes from the caller: Sentry sends the lines of code around a frame. */
function refusal(): Error {
  const detail = `Failing row contains (${row}).`;
  return new NotNullConstraintViolationException(Object.assign(new Error(`null value in column "name" violates not-null constraint\n - detail: ${detail}`), { code: '23502', column: 'name', detail, severity: 'ERROR', table: 'account' }));
}

if (kind === 'start') {
  // The API itself, without the port it needs.
  await import('@app/server');
} else if (kind === 'rejection') {
  setupGracefulShutdown({ close: async () => { await Sentry.close(2_000); }, logger, name: 'test' });
  void Promise.reject(refusal());
} else {
  if (kind === 'exceptions') setTimeout(() => { throw refusal(); }, 1);
  setTimeout(() => { throw kind === 'plain' ? new TypeError('Not a row') : refusal(); }, 0);
}
