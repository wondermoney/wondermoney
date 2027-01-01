import { randomBytes } from 'node:crypto';

import type { ConfigurationSource } from '@config/configuration';
import { checkLocalDbTarget } from '@config/local-db-guard';

export interface SetupTestUserPassword {
  readonly generated: boolean;
  readonly password: string;
}

/** Refuse to run `setup-test-user.ts` against anything other than a local database. */
export function assertSetupTestUserTarget(
  env: ConfigurationSource = process.env,
): void {
  const result = checkLocalDbTarget({
    command: 'setup:test',
    env,
    localOnly: true,
    optIn: false,
  });

  if (!result.allowed) {
    throw new Error(result.message.trim());
  }
}

/**
 * Password for the test user created by `setup-test-user.ts`.
 * Uses `SETUP_TEST_USER_PASSWORD` when set; otherwise generates a cryptographically random
 * password (24 bytes -> 32 base64url characters) to be printed once in the script summary.
 */
export function resolveSetupTestUserPassword(
  env: ConfigurationSource = process.env,
  generatePassword: () => string = () => randomBytes(24).toString('base64url'),
): SetupTestUserPassword {
  const configured = env['SETUP_TEST_USER_PASSWORD']?.trim();
  if (configured) {
    return { generated: false, password: configured };
  }

  return { generated: true, password: generatePassword() };
}
