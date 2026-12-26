import cors, { type CorsOptions } from 'cors';
import type { Request } from 'express';

import { isCorsOriginAllowed } from '@utils/constants';
import logger from '@utils/logger';

const corsOptions: CorsOptions = {
  credentials: true,
  origin(origin, callback) {
    if (!origin || isCorsOriginAllowed(origin)) {
      callback(null, true);
    } else {
      logger.error({ origin }, 'CORS error: origin not allowed');
      callback(new Error('Not allowed by CORS'));
    }
  },
};

// The confirmation page lives on the API. Its same-origin form POST has the API origin,
// which is normally absent from the web app allowlist. Give this route no CORS access at
// all. The confirmation handler requires the configured auth origin before it verifies.
export const browserCors = cors<Request>((req, done) => {
  const confirmation = req.method === 'POST' && req.path === '/api/auth/verify-email';
  done(null, confirmation ? { origin: false } : corsOptions);
});
