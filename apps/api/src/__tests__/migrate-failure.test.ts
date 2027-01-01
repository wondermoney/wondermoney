import { inspect } from 'node:util';

import { DriverException, NotNullConstraintViolationException } from '@mikro-orm/core';
import { describe, expect, it } from 'vitest';

import { migrationFailure } from '@app/migrate';

const printed = (error: unknown, migration?: string) => migrationFailure(error, migration).map((part) => (typeof part === 'string' ? part : inspect(part))).join(' ');
const driver = (message: string, fields: object) => Object.assign(new Error(message), { severity: 'ERROR', ...fields });

describe('what a failed migration prints', () => {
  it('names the migration, the table and the constraint, and quotes no row', () => {
    const detail = 'Failing row contains (Corner Shop, 4273.91).';
    const output = printed(new NotNullConstraintViolationException(driver(`new row violates check\n - detail: ${detail}`, { code: '23514', constraint: 'account_name_check', detail, table: 'account' })), 'Migration20270101000000.js');

    expect(output).toContain('[migrate] failed in Migration20270101000000 ');
    expect(output).toContain('code 23514, table account, constraint account_name_check');
    expect(output).not.toMatch(/Corner Shop|4273/);
  });

  it('keeps what Postgres says about the SQL itself, which names no value', () => {
    const output = printed(new DriverException(driver('column "nope" does not exist\n - hint: Corner Shop', { code: '42703' })), 'Migration20270101000000');

    expect(output).toContain('column "nope" does not exist');
    expect(output).not.toContain('Corner Shop');
  });

  it('keeps why the database would not let it in', () => {
    expect(printed(driver('password authentication failed for user "wonder"', { code: '28P01', severity: 'FATAL' }))).toContain('[migrate] failed password authentication failed for user "wonder"');
  });

  it('keeps the way out that a migration words for whoever upgrades', () => {
    expect(printed(new DriverException(driver('Go back to WonderMoney 1.32, then upgrade again.', { code: 'P0001' })))).toContain('[migrate] failed Go back to WonderMoney 1.32, then upgrade again.');
  });

  it('prints any other failure as it is', () => {
    const error = new Error('This database stopped part-way');

    expect(migrationFailure(error)).toEqual(['[migrate] failed', error]);
  });
});
