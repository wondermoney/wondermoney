// First: `.env` must be loaded before any module below reads `process.env` while it loads.
import '@app/config/preload-dotenv';

import { assertEnv } from '@app/config/env';
import { routeAiSdkWarningsToLogger } from '@service/ai/ai-sdk-warnings';
import { reportCountryDatabase } from '@service/analytics/signup-country';
import { closeBetterAuthPool } from '@service/auth/better-auth';
import { logSignupGuardSettings } from '@service/auth/signup-guard';
import { logEmailSettings } from '@service/email/email-transport';
import { setupGracefulShutdown } from '@utils/graceful-shutdown';
import logger from '@utils/logger';

import Application from './app';
import { closeDatabase } from './database/di';

const startServer = async () => {
  // Fail fast, loudly, and with every problem listed at once. Otherwise a missing required
  // secret degrades silently — e.g. a missing auth secret could produce an API that boots
  // cleanly, serves traffic, and fails to validate credentials correctly.
  assertEnv('api');
  // What password sign-up asks for, and any of its settings that take no effect.
  logSignupGuardSettings(process.env);
  logEmailSettings();
  // AI SDK warnings go to the log, not to `console.error`, where Sentry reports them as errors.
  routeAiSdkWarningsToLogger();

  const application = new Application();
  await application.connect();
  await application.init();
  reportCountryDatabase();

  setupGracefulShutdown({
    close: async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          application.server.close((error) => {
            if (error) reject(error);
            else resolve();
          });
        });
      } finally {
        await Promise.allSettled([closeDatabase(), closeBetterAuthPool()]);
      }
    },
    logger,
    name: 'api',
  });
};

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  // With Sentry on, its handler for rejections keeps Node from ending the process with 1 itself.
  process.exitCode = 1;
  throw err;
});
