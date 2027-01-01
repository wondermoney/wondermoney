import type { ConfigurationSource } from '@config/configuration';

/**
 * better-auth identity/token helper for `e2e-household-flow.sh`.
 *
 * The household e2e proof used to provision users through the Supabase admin API and
 * exchange passwords for Supabase access tokens. Post better-auth there is no such
 * endpoint: identities are created in-process (`createBetterAuthUser`, wrapping
 * better-auth's `signUpEmail`) against the same `better_auth` schema the running API
 * uses, and tokens are minted by signing in over HTTP against that running API
 * (`POST /api/auth/sign-in/email`). The `bearer` plugin exposes the opaque session
 * token — the value `getAuthSession` accepts via `Authorization: Bearer` — as the
 * `set-auth-token` response header.
 *
 * Every subcommand verifies that the database target (`DATABASE_URL` / `DB_*`), psql
 * environment (`PG*`), and `API_URL` are strictly local before touching anything.
 *
 * Subcommands. stdout carries ONLY the machine-readable value; diagnostics go to stderr,
 * so the shell can capture ids/tokens without polluting them, and nothing is ever echoed.
 *
 *   check                       -> verifies DB, psql env, and API_URL are strictly local
 *   create <email> [password]   -> prints the better-auth user id
 *   signin <email> [password]   -> prints a bearer session token
 *   delete <email>              -> removes the better-auth user (idempotent)
 *
 * Env:
 *   ENV_FILE           path to the API .env holding DB_* (loaded before the auth module imports,
 *                      because better-auth builds its pg Pool from DB_* at module-evaluation time)
 *   API_URL            running API base URL (must be loopback); defaults to http://localhost:3001
 *   E2E_TEST_PASSWORD  preferred channel for the password (avoids exposing it in process argv)
 *
 * Usage:
 *   NODE_ENV=development E2E_TEST_PASSWORD=... NODE_OPTIONS='--import=tsx' \
 *     node src/database/scripts/e2e-household-flow.auth.ts create a@b.test
 */
import { pathToFileURL } from 'node:url';

import { scriptFailure } from '@app/database/utils/script-failure';
import { loadDotenv } from '@config/load-dotenv';
import { checkLocalDbTarget, checkLocalHttpUrl, checkLocalPsqlEnv } from '@config/local-db-guard';

const COMMAND = 'e2e-household-flow';
const DEFAULT_API_URL = 'http://localhost:3001';

/** Verify database, psql env, and API targets are strictly local before any e2e action runs. */
export function assertE2eHouseholdTargets(
  env: ConfigurationSource = process.env,
): { apiUrl: string } {
  const dbCheck = checkLocalDbTarget({ command: COMMAND, env, localOnly: true, optIn: false });
  if (!dbCheck.allowed) throw new Error(dbCheck.message.trim());

  const psqlCheck = checkLocalPsqlEnv({ command: COMMAND, env });
  if (!psqlCheck.allowed) throw new Error(psqlCheck.message.trim());

  const apiUrl = env['API_URL']?.trim() || DEFAULT_API_URL;
  const httpCheck = checkLocalHttpUrl({ command: COMMAND, url: apiUrl });
  if (!httpCheck.allowed) throw new Error(httpCheck.message.trim());

  return { apiUrl };
}

/** Prefer `E2E_TEST_PASSWORD` from the environment, falling back to an explicit CLI argument. */
export function resolveE2eAuthPassword(
  cliArg: string | undefined,
  env: ConfigurationSource = process.env,
): string | undefined {
  const fromEnv = env['E2E_TEST_PASSWORD']?.trim();
  if (fromEnv) return fromEnv;
  const fromCli = cliArg?.trim();
  return fromCli ? fromCli : undefined;
}

function fail(message: string): never {
  console.error(`e2e auth helper: ${message}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const [command, email, cliPassword] = process.argv.slice(2);
  if (!command) return fail('usage: <check|create|signin|delete> [email] [password]');

  // Load the API .env and assert local targets BEFORE importing better-auth: the module builds
  // its pg Pool from DB_* at import time. A value already exported by the caller wins over the file.
  loadDotenv({ path: process.env['ENV_FILE'] ?? './.env' });
  const { apiUrl } = assertE2eHouseholdTargets(process.env);

  if (command === 'check') return;

  if (!email) return fail('usage: <create|signin|delete> <email> [password]');

  if (command === 'create') {
    const password = resolveE2eAuthPassword(cliPassword, process.env);
    if (!password) return fail('create requires a password (set E2E_TEST_PASSWORD or pass it as an argument)');
    const { closeBetterAuthPool, createBetterAuthUser } = await import('@service/auth/better-auth');
    try {
      const { id } = await createBetterAuthUser({ email, password });
      process.stdout.write(`${id}\n`);
    } finally {
      await closeBetterAuthPool();
    }
    return;
  }

  if (command === 'signin') {
    const password = resolveE2eAuthPassword(cliPassword, process.env);
    if (!password) return fail('signin requires a password (set E2E_TEST_PASSWORD or pass it as an argument)');
    const response = await fetch(`${apiUrl}/api/auth/sign-in/email`, {
      body: JSON.stringify({ email, password }),
      // better-auth refuses a fetch-initiated sign-in without an Origin; the web app's is trusted.
      headers: { 'Content-Type': 'application/json', Origin: process.env['APP_URL'] ?? 'http://localhost:3000' },
      method: 'POST',
    });
    if (!response.ok) return fail(`sign-in failed with HTTP ${response.status}`);
    // The bearer plugin mirrors the session token into `set-auth-token`; fall back to the
    // body's `token` (the same opaque session token) if a proxy strips the header.
    let token = response.headers.get('set-auth-token');
    if (!token) {
      const payload = (await response.json()) as { token?: string };
      token = payload.token ?? null;
    }
    if (!token) return fail('sign-in response did not expose a bearer token');
    process.stdout.write(`${token}\n`);
    return;
  }

  if (command === 'delete') {
    const { closeBetterAuthPool, deleteBetterAuthUserByEmail } = await import('@service/auth/better-auth');
    try {
      await deleteBetterAuthUserByEmail(email);
    } finally {
      await closeBetterAuthPool();
    }
    return;
  }

  return fail(`unknown command: ${command}`);
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  try {
    await main();
  } catch (error) {
    console.error(...scriptFailure(error, 'e2e auth helper:'));
    process.exit(1);
  }
}
