/**
 * Loads `.env` before any other module of an entrypoint. ESM evaluates a module's imports before
 * its own code, and several modules (`config/env.ts`, `utils/constants.ts`, Sentry's set-up) read
 * `process.env` while they load. So the server and the worker import this first, and `.env` is in
 * place before any of them reads it. A variable already set in the environment still wins
 * (`load-dotenv.ts`).
 */
import { loadDotenv } from './load-dotenv';

loadDotenv();
