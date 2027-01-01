import { buildSentryOptions } from '@service/sentry-options';

import * as Sentry from '@sentry/node';

import { scrubConsole } from '@service/scrub-console';

// Imported first by both `app.ts` and `worker.ts`, so one config covers the API and the worker.
Sentry.init(buildSentryOptions());
scrubConsole();
