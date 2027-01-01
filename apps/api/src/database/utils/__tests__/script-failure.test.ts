import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import { seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { scriptFailure } from '../script-failure';

const db = useTestDatabase();

const printed = (error: unknown, label?: string) => scriptFailure(error, label).map((part) => (typeof part === 'string' ? part : inspect(part))).join(' ');
async function failureOf(sql: string, params: unknown[] = []): Promise<unknown> {
  try {
    await db.em().execute(sql, params);
  } catch (error) {
    return error;
  }
  throw new Error('The query was accepted');
}

describe('what a failed script prints', () => {
  it('names the table, the column and the place of a refused write, and quotes no row', async () => {
    const { appuser } = await seedHousehold(db.em());
    const error = await failureOf('update appuser set first_name = ?, appuser_key = null where appuser_key = ?', ['Corner Shop 4273.91', appuser.appuserKey]);
    // The premise: what the ORM throws does quote the row.
    expect(String(error)).toContain('Corner Shop');

    const output = printed(error, 'repair failed:');
    expect(output).toMatch(/^repair failed: ScrubbedDatabaseError: /u);
    expect(output).toContain('code 23502, table appuser, column appuser_key');
    expect(output).toMatch(/script-failure\.test\.ts:\d+/u);
    expect(output).not.toMatch(/Corner Shop|4273/u);
  });

  it('keeps what Postgres says about the SQL', async () => {
    expect(printed(await failureOf('select nope from appuser'))).toContain('column "nope" does not exist');
  });

  it('prints an error of its own by its message', () => {
    expect(scriptFailure(new Error('Unknown argument: --aply'))).toEqual(['Unknown argument: --aply']);
    expect(scriptFailure('stopped', 'repair failed:')).toEqual(['repair failed:', 'stopped']);
  });

  it('says which server a script could not reach, and exits with 1', () => {
    const script = fileURLToPath(new URL('../../scripts/instance-admin.ts', import.meta.url));
    const { status, stderr } = spawnSync(process.execPath, ['--import', 'tsx', script, 'list'], {
      encoding: 'utf8', env: { APP_ENV: 'test', DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', DOTENV_CONFIG_PATH: '/dev/null', HOME: process.env['HOME'], NODE_ENV: 'test', PATH: process.env['PATH'] }, timeout: 60_000,
    });

    expect(stderr).toContain('connect ECONNREFUSED 127.0.0.1:1');
    expect(status).toBe(1);
  }, 90_000);
});
