import { inspect } from 'node:util';

import { CheckConstraintViolationException, ConnectionException, UniqueConstraintViolationException } from '@mikro-orm/core';
import { describe, expect, it } from 'vitest';

import { reportableSyncError } from '@service/bank-sync-run/database-error';

import { errorText, isDatabaseError, ScrubbedDatabaseError, scrubDatabaseError } from '../database-error';

/** What MikroORM throws on a duplicate: its message and the driver's `detail` quote the row. */
function quotingDuplicate() {
  const driver = Object.assign(new Error('insert into "transaction" values (12.50, \'Corner Shop\') - duplicate key value violates unique constraint "transaction_external_id_unique"'), {
    code: '23505', column: 'external_id', constraint: 'transaction_external_id_unique', detail: 'Key (external_id)=(Corner Shop 12.50) already exists.', severity: 'ERROR',
  });
  driver.stack = `error: ${driver.message}\n    at Parser.parseErrorMessage (pg-protocol/parser.js:1:1)\n    at persistSyncedRow (sync.js:2:2)`;
  return new UniqueConstraintViolationException(driver);
}

describe('a database error as it may be reported', () => {
  it('names the error, its SQLSTATE, constraint and column, and keeps the driver stack frames', () => {
    const scrubbed = scrubDatabaseError(quotingDuplicate()) as Error;

    expect(scrubbed).toBeInstanceOf(ScrubbedDatabaseError);
    expect(scrubbed.message).toBe('Database error: UniqueConstraintViolationException, code 23505, constraint transaction_external_id_unique, column external_id');
    // Sentry groups and locates by the frames: where the driver failed, not only where it was caught.
    expect(scrubbed.stack).toContain('persistSyncedRow (sync.js:2:2)');
  });

  it('never carries the row: not in the message, the stack, a cause or its own fields', () => {
    const scrubbed = scrubDatabaseError(quotingDuplicate()) as Error;

    expect(JSON.stringify({ cause: scrubbed.cause, fields: Object.entries(scrubbed), message: scrubbed.message, stack: scrubbed.stack })).not.toMatch(/Corner Shop|12\.50/);
  });

  it('keeps no line of a quoted value, even one shaped like a stack frame', () => {
    // A note with line breaks (a CSV import, say): one line reads like prose "at …", one exactly like a V8 frame.
    const note = "Dinner\nat Luigi's with Ana\n    at payBack (ledger.js:12:3)";
    const driver = Object.assign(new Error(`new row for relation "transaction" violates check constraint "transaction_notes_check"`), {
      code: '23514', constraint: 'transaction_notes_check', detail: `Failing row contains (${note}).`, severity: 'ERROR',
    });
    driver.stack = `error: ${driver.message}\n${driver.detail}\n    at Parser.parseErrorMessage (pg-protocol/parser.js:1:1)\n    at persistSyncedRow (sync.js:2:2)`;
    const scrubbed = scrubDatabaseError(new CheckConstraintViolationException(driver)) as Error;

    expect(scrubbed.stack).not.toMatch(/Luigi|Ana|payBack|ledger\.js/);
    expect(scrubbed.stack).toContain('persistSyncedRow (sync.js:2:2)');
  });

  it('leaves any other error as it is', () => {
    const bug = new TypeError("Cannot read properties of undefined (reading 'amount')");

    expect(scrubDatabaseError(bug)).toBe(bug);
  });

  it("counts our database's refused connection as a database error, whatever code it copied", () => {
    const refused = new ConnectionException(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' }));

    expect(isDatabaseError(refused)).toBe(true);
  });

  it('counts an error already scrubbed as a database error, and leaves it as it is', () => {
    const scrubbed = scrubDatabaseError(quotingDuplicate());

    expect(isDatabaseError(scrubbed)).toBe(true);
    expect(scrubDatabaseError(scrubbed)).toBe(scrubbed);
    expect(reportableSyncError(scrubbed)).toBe(scrubbed);
  });

  it('scrubs the errors an error holds and the text it took from them, and keeps the rest of it', () => {
    const duplicate = quotingDuplicate();
    const holder = Object.assign(new RangeError(`Could not save: ${duplicate.message}`, { cause: new AggregateError([duplicate], 'Several failed') }), { status: 503 });
    duplicate.cause = holder; // Each holds the other.
    const scrubbed = scrubDatabaseError(holder) as typeof holder;

    expect(scrubbed).toBeInstanceOf(RangeError);
    expect(scrubbed.status).toBe(503);
    expect(scrubbed.message).toBe('Could not save: UniqueConstraintViolationException, code 23505, constraint transaction_external_id_unique, column external_id');
    expect((scrubbed.cause as AggregateError).errors[0]).toBeInstanceOf(ScrubbedDatabaseError);
    expect(inspect(scrubbed, { depth: 9 })).not.toMatch(/Corner Shop|12\.50/);
    // What was thrown is left alone.
    expect(holder.message).toContain('Corner Shop');
  });

  it('puts any error in words that quote no row', () => {
    expect(errorText(quotingDuplicate())).not.toMatch(/Corner Shop|12\.50/);
    expect(errorText(new Error('The bank answered 503'))).toBe('The bank answered 503');
    expect(errorText('stopped')).toBe('stopped');
  });
});
