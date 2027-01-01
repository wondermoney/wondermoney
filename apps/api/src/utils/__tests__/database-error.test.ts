import { inspect } from 'node:util';

import { CheckConstraintViolationException, ConnectionException, MetadataError, UniqueConstraintViolationException, ValidationError } from '@mikro-orm/core';
import { describe, expect, it } from 'vitest';

import { reportableSyncError } from '@service/bank-sync-run/database-error';

import { errorText, isDatabaseError, ScrubbedDatabaseError, scrubDatabaseError, scrubLogArgument } from '../database-error';

const ROW = /Corner Shop|12\.50/;
/** Everything of an error that a log or Sentry could write. */
const allOf = (error: unknown) => inspect(error, { depth: 9, showHidden: true });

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
    // A text that repeats the row is not kept in part: the reason says enough.
    expect(scrubbed.message).toBe('UniqueConstraintViolationException, code 23505, constraint transaction_external_id_unique, column external_id');
    expect((scrubbed.cause as AggregateError).errors[0]).toBeInstanceOf(ScrubbedDatabaseError);
    expect(inspect(scrubbed, { depth: 9 })).not.toMatch(/Corner Shop|12\.50/);
    // What was thrown is left alone.
    expect(holder.message).toContain('Corner Shop');
  });

  it('keeps the SQLSTATE and the constraint in fields, for a caller that tells refusals apart', () => {
    expect(scrubDatabaseError(quotingDuplicate())).toMatchObject({ code: '23505', constraint: 'transaction_external_id_unique' });
    expect(Object.keys(scrubDatabaseError(new ValidationError('Nothing')) as object)).not.toContain('code');
  });

  it('scrubs a plain copy of a database error, as pg-boss emits one', () => {
    const error = Object.assign(quotingDuplicate(), { where: 'JSON data, line 1: Corner Shop' });
    const emitted = { ...(error as object), message: error.message, queue: 'account-initial-sync', stack: error.stack, worker: 'a' };
    expect(JSON.stringify(emitted)).toMatch(ROW);

    for (const scrubbed of [scrubDatabaseError(emitted), (scrubLogArgument({ error: emitted }) as { error: unknown }).error]) {
      expect(scrubbed).toBeInstanceOf(ScrubbedDatabaseError);
      expect(allOf(scrubbed)).not.toMatch(ROW);
      expect((scrubbed as Error).stack).toContain('persistSyncedRow (sync.js:2:2)');
    }
  });

  it('scrubs an entity the ORM refuses to write, naming the entity and the field', () => {
    class Transaction { description = 'Corner Shop'; settlementAmount = 12.5; }
    const refused = new ValidationError("Value for Transaction.currency is required, 'undefined' found\nentity: Transaction { description: 'Corner Shop', settlementAmount: 12.50 }", new Transaction());
    const scrubbed = scrubDatabaseError(refused) as Error;

    expect(scrubbed.message).toBe('Database error: ValidationError, Value for Transaction.currency is required');
    expect(allOf(scrubbed)).not.toMatch(ROW);
    // About our own classes, and it says what is wrong with them.
    const metadata = new MetadataError("Transaction.currency is missing 'entity' option");
    expect(scrubDatabaseError(metadata)).toBe(metadata);
  });

  it('keeps the text of an error around or beside a database error only when it repeats nothing of it', () => {
    const duplicate = quotingDuplicate();
    duplicate.message += '\n - detail: Key (external_id)=(Corner Shop 12.50) already exists.';
    const reason = 'UniqueConstraintViolationException, code 23505, constraint transaction_external_id_unique, column external_id';
    // Only what Postgres said, without what the ORM added to it.
    const wrapper = new Error(`Could not save: ${duplicate.message.split('\n - detail: ')[0]}`, { cause: duplicate });
    const sibling = new Error(duplicate.message);
    const other = new Error('The bank answered 503');
    const scrubbed = scrubDatabaseError(new AggregateError([wrapper, sibling, other], 'Several failed')) as AggregateError;

    expect(scrubbed.message).toBe('Several failed');
    expect((scrubbed.errors as Error[]).map(({ message }) => message)).toEqual([reason, reason, 'The bank answered 503']);
    expect(scrubbed.errors[2]).toBe(other);
    expect(allOf(scrubbed)).not.toMatch(ROW);
  });

  it('scrubs a database error and a text that an error keeps in a field of its own', () => {
    const duplicate = quotingDuplicate();
    const scrubbed = scrubDatabaseError(Object.assign(new Error('Could not save'), { original: duplicate, text: duplicate.message }));

    expect((scrubbed as Error).message).toBe('Could not save');
    expect(allOf(scrubbed)).not.toMatch(ROW);
  });

  it('scrubs a database error and its text in the lists and plain objects an error keeps', () => {
    const duplicate = quotingDuplicate();
    const held = { results: [{ reason: duplicate, status: 'rejected' }], seen: { texts: [duplicate.message] } };
    const scrubbed = scrubDatabaseError(Object.assign(new Error('Could not save'), held)) as Error & typeof held;

    expect(scrubbed.results[0]?.reason).toBeInstanceOf(ScrubbedDatabaseError);
    expect(scrubbed.results[0]?.status).toBe('rejected');
    expect(allOf(scrubbed)).not.toMatch(ROW);
    // The error itself is left as it was.
    expect(held.results[0]?.reason).toBe(duplicate);
  });

  it.each<[string, () => unknown]>([
    ['a frozen error', () => Object.freeze(new Error('Could not save', { cause: quotingDuplicate() }))],
    ['a cause that cannot be redefined', () => Object.defineProperty(new Error('Could not save'), 'cause', { value: quotingDuplicate() })],
    ['a field that cannot be read', () => Object.defineProperty(new Error('Could not save', { cause: quotingDuplicate() }), 'broken', { enumerable: true, get() { throw new Error('No'); } })],
  ])('scrubs %s', (_, make) => {
    const scrubbed = scrubDatabaseError(make());

    expect((scrubbed as Error).message).toBe('Could not save');
    expect((scrubbed as Error).cause).toBeInstanceOf(ScrubbedDatabaseError);
    expect(allOf(scrubbed)).not.toMatch(ROW);
  });

  it('says so in fixed words when an error cannot be read at all', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    for (const scrub of [scrubDatabaseError, scrubLogArgument]) expect((scrub(proxy) as Error).message).toBe('An error that could not be described');
    expect(errorText(proxy)).toBe('An error that could not be described');
  });

  it.each<[string, (error: Error) => unknown]>([
    ['an object in a field', (error) => ({ ctx: { error } })],
    ['a list', (error) => [new Error('first'), error]],
    ['settled results in a field', (error) => ({ results: [{ status: 'fulfilled', value: 1 }, { reason: error, status: 'rejected' }] })],
  ])('scrubs an error in %s of a log call', (_, hold) => {
    const scrubbed = scrubLogArgument(hold(quotingDuplicate()));

    expect(allOf(scrubbed)).not.toMatch(ROW);
    expect(allOf(scrubbed)).toContain('code 23505');
  });

  it('leaves an argument of a log call without a database error as it is', () => {
    const argument = { amount: Number.NaN, get broken(): string { throw new Error('No'); }, ctx: { error: new Error('The bank answered 503') }, list: [1, 2] };

    expect(scrubLogArgument(argument)).toBe(argument);
  });

  it('puts any error in words that quote no row', () => {
    expect(errorText(quotingDuplicate())).not.toMatch(/Corner Shop|12\.50/);
    expect(errorText(new Error('The bank answered 503'))).toBe('The bank answered 503');
    expect(errorText('stopped')).toBe('stopped');
  });
});
