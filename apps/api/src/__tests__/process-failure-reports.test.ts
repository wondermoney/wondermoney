import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./__helpers__/failing-process.ts', import.meta.url));

/** A real process, since Sentry and Node decide together what an uncaught error prints and how the process ends. */
function endedOn(kind: string) {
  const { status, stderr, stdout } = spawnSync(process.execPath, ['--import', 'tsx', script, kind, 'Corner Shop, 4273.91'], {
    encoding: 'utf8', env: { APP_ENV: 'test', DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', DOTENV_CONFIG_PATH: '/dev/null', HOME: process.env['HOME'], NODE_ENV: 'test', PATH: process.env['PATH'] }, timeout: 60_000,
  });
  return { output: stderr + stdout, sent: stdout.split('\n').filter((line) => line.startsWith('SENT ')).join('\n'), status };
}

describe('a process that ends on an error nobody caught', () => {
  it.each([
    ['an exception', 'exception'], ['a second exception while it ends', 'exceptions'], ['a rejection', 'rejection'],
  ])('reports %s from the database without the row, and exits with 1', (_, kind) => {
    const { output, sent, status } = endedOn(kind);

    expect(status).toBe(1);
    expect(output).not.toMatch(/Corner Shop|4273/u);
    expect(sent).toContain('code 23502, table account, column name');
    // Printed as well, for the container's log.
    expect(output.replace(sent, '')).toContain('code 23502, table account, column name');
  }, 90_000);

  it('exits with 1 when the API cannot start', () => {
    const { output, status } = endedOn('start');

    expect(output).toContain('Failed to start server');
    expect(status).toBe(1);
  }, 90_000);

  it('prints any other exception as it is', () => {
    const { output, sent, status } = endedOn('plain');

    expect(status).toBe(1);
    expect(sent).toContain('Not a row');
    expect(output.replace(sent, '')).toMatch(/TypeError: Not a row\n\s+at /u);
  }, 90_000);
});
