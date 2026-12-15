import { describe, expect, it } from 'vitest';

import { type DuplicateCandidate, idKindOf, planDuplicateRepair, type ReconnectWindow } from '../enable-banking-duplicate-plan';

/*
 * Which stored Enable Banking rows of one account the duplicate repair merges, and which it leaves
 * alone: the shapes the sync stored before it stopped keying rows on `transaction_id`, and the
 * purchases that only look alike.
 */

const HOUR = 60 * 60 * 1000;
let nextKey = 1;
let nextSync = Date.parse('2026-11-01T08:00:00Z');
/** Pendings are written by syncs before any booked row was booked, unless a test says otherwise. */
let nextPendingSync = Date.parse('2026-10-01T08:00:00Z');

/** A −30 € purchase at Pingo Doce, written by its own sync run unless `syncedAt` says otherwise. */
function row(overrides: Partial<DuplicateCandidate> & Pick<DuplicateCandidate, 'enableBankingTransactionId'>): DuplicateCandidate {
  nextSync += 6 * HOUR;
  return { amount: -30, currencyCode: 'EUR', day: '2026-11-02', description: 'COMPRA 4321 PINGO DOCE LISBOA', hidden: false, merchant: 'Pingo Doce', status: 'BOOKED', syncedAt: [nextSync], touches: [], transactionKey: nextKey++, updatedAt: nextSync, ...overrides };
}

/** A pending stored under the `transaction_id` the bank gave it on one fetch. */
const pendingUnder = (transactionId: string, overrides: Partial<DuplicateCandidate> = {}) => {
  nextPendingSync += 6 * HOUR;
  return row({ day: '2026-11-01', enableBankingTransactionId: transactionId, externalTransactionId: transactionId, status: 'PENDING', syncedAt: [nextPendingSync], ...overrides });
};
/** A booked row stored under a legacy `transaction_id`. */
const bookedUnder = (transactionId: string, overrides: Partial<DuplicateCandidate> = {}) => row({ enableBankingTransactionId: transactionId, externalTransactionId: transactionId, ...overrides });
/** A booked row keyed on its `entry_reference`. */
const bookedWithEntryReference = (entryReference: string, overrides: Partial<DuplicateCandidate> = {}) => row({ enableBankingTransactionId: entryReference, externalTransactionId: `tx-${entryReference}`, ...overrides });

describe('planning the Enable Banking duplicate repair', () => {
  it('merges the pendings stored once per transaction_id into their booked version', () => {
    const booked = bookedWithEntryReference('ER-1');
    const first = pendingUnder('p-0');
    const second = pendingUnder('p-1');

    expect(planDuplicateRepair([first, booked, second])).toEqual({
      merges: [{ identityFrom: booked.transactionKey, keep: booked.transactionKey, remove: [first.transactionKey, second.transactionKey], shape: 'pending_per_transaction_id' }],
      review: [],
    });
  });

  it('merges a booked row stored twice under two transaction_ids, keeping the one the sync refreshed last', () => {
    const older = bookedUnder('tx-v1', { updatedAt: Date.parse('2026-11-03T00:00:00Z') });
    const newer = bookedUnder('tx-v2', { updatedAt: Date.parse('2026-11-05T00:00:00Z') });

    expect(planDuplicateRepair([older, newer]).merges).toEqual([{ identityFrom: newer.transactionKey, keep: newer.transactionKey, remove: [older.transactionKey], shape: 'booked_twice' }]);
  });

  it('keeps the booked copy keyed on its entry_reference over one keyed on a transaction_id or a content hash', () => {
    const legacy = bookedUnder('tx-v1', { updatedAt: Date.parse('2026-12-01T00:00:00Z') });
    const hashed = row({ enableBankingTransactionId: 'enable_banking:abc', updatedAt: Date.parse('2026-12-01T00:00:00Z') });
    const stable = bookedWithEntryReference('ER-1', { updatedAt: Date.parse('2026-11-03T00:00:00Z') });

    expect(planDuplicateRepair([legacy, stable]).merges[0]).toMatchObject({ keep: stable.transactionKey, remove: [legacy.transactionKey] });
    expect(planDuplicateRepair([legacy, hashed]).merges[0]).toMatchObject({ keep: hashed.transactionKey, remove: [legacy.transactionKey] });
  });

  it('merges a never-promoted pending the bank sent without a creditor into its booked version', () => {
    const pending = pendingUnder('p-0', { description: 'COMPRA 4321 PINGO DOCE LISBOA', merchant: 'COMPRA 4321 PINGO DOCE LISBOA' });
    const booked = bookedWithEntryReference('ER-1', { description: 'Pingo Doce', merchant: 'Pingo Doce' });

    expect(planDuplicateRepair([pending, booked]).merges).toEqual([{ identityFrom: booked.transactionKey, keep: booked.transactionKey, remove: [pending.transactionKey], shape: 'booked_beside_pending' }]);
  });

  it('keeps the row a person touched and gives it the booked row\'s identity', () => {
    const categorized = pendingUnder('p-0', { touches: ['category', 'notes'] });
    const copy = pendingUnder('p-1');
    const booked = bookedWithEntryReference('ER-1');

    expect(planDuplicateRepair([categorized, copy, booked]).merges).toEqual([{ identityFrom: booked.transactionKey, keep: categorized.transactionKey, remove: [copy.transactionKey, booked.transactionKey].sort((a, b) => a - b), shape: 'pending_per_transaction_id' }]);
  });

  it('leaves a group with two touched rows for a person to look at', () => {
    const pending = pendingUnder('p-0', { touches: ['notes'] });
    const booked = bookedWithEntryReference('ER-1', { touches: ['category'] });

    expect(planDuplicateRepair([pending, booked])).toEqual({ merges: [], review: [{ reason: 'several_rows_touched', transactionKeys: [pending.transactionKey, booked.transactionKey] }] });
  });

  it('leaves a group alone when the row it would keep is hidden beside a visible copy', () => {
    const hidden = pendingUnder('p-0', { hidden: true, touches: ['hidden', 'notes'] });
    const booked = bookedWithEntryReference('ER-1');

    expect(planDuplicateRepair([hidden, booked])).toMatchObject({ merges: [], review: [{ reason: 'kept_row_hidden' }] });
  });

  it('does not keep a copy a person only hid or marked reviewed', () => {
    const hidden = pendingUnder('p-0', { hidden: true, touches: ['hidden'] });
    const reviewed = pendingUnder('p-1', { touches: ['reviewed'] });
    const booked = bookedWithEntryReference('ER-1', { touches: ['reviewed'] });

    expect(planDuplicateRepair([hidden, reviewed, booked]).merges).toEqual([{ identityFrom: booked.transactionKey, keep: booked.transactionKey, remove: [hidden.transactionKey, reviewed.transactionKey], shape: 'pending_per_transaction_id' }]);
  });

  describe('never merges two purchases that only look alike', () => {
    it.each([
      ['booked on different days', () => [bookedUnder('tx-a', { day: '2026-11-02' }), bookedUnder('tx-b', { day: '2026-11-03' })]],
      ['pending on different days', () => [pendingUnder('p-a', { day: '2026-11-01' }), pendingUnder('p-b', { day: '2026-10-31' })]],
      ['booked, each with its own entry_reference', () => [bookedWithEntryReference('ER-1'), bookedWithEntryReference('ER-2')]],
      ['booked, each with its own entry_reference equal to its transaction_id', () => [
        row({ enableBankingTransactionId: 'REF-1', entryReference: 'REF-1', externalTransactionId: 'REF-1' }),
        row({ enableBankingTransactionId: 'REF-2', entryReference: 'REF-2', externalTransactionId: 'REF-2' }),
      ]],
      ['booked, each with its own entry_reference regardless of transaction_id', () => [
        row({ enableBankingTransactionId: 'tx-1', entryReference: 'ER-1', externalTransactionId: 'tx-1' }),
        row({ enableBankingTransactionId: 'tx-2', entryReference: 'ER-2', externalTransactionId: 'tx-2' }),
      ]],
      ['identical rows the sync numbered in one fetch', () => [row({ enableBankingTransactionId: 'enable_banking:abc' }), row({ enableBankingTransactionId: 'enable_banking:abc:1' })]],
      ['booked rows one sync run wrote together', () => { const at = Date.parse('2026-11-02T10:00:00Z'); return [bookedUnder('tx-a', { syncedAt: [at] }), bookedUnder('tx-b', { syncedAt: [at + 1000] })]; }],
      ['another amount', () => [bookedUnder('tx-a'), bookedUnder('tx-b', { amount: -31 })]],
      ['the same amount the other way', () => [bookedUnder('tx-a'), bookedUnder('tx-b', { amount: 30 })]],
      ['another currency', () => [bookedUnder('tx-a'), bookedUnder('tx-b', { currencyCode: 'USD' })]],
      ['another merchant', () => [bookedUnder('tx-a'), bookedUnder('tx-b', { description: 'Continente', merchant: 'Continente' })]],
      ['a pending dated after the booked row', () => [bookedWithEntryReference('ER-1', { day: '2026-11-02' }), pendingUnder('p-0', { day: '2026-11-03' })]],
      ['a pending more than the window before the booked row', () => [bookedWithEntryReference('ER-1', { day: '2026-11-08' }), pendingUnder('p-0', { day: '2026-11-02' })]],
    ])('%s', (_name, rows) => {
      expect(planDuplicateRepair(rows()).merges).toEqual([]);
    });
  });

  describe('a pending the bank listed beside the booked row', () => {
    const mondayBookedAt = Date.parse('2026-11-04T10:00:00Z');
    /** Monday's coffee, booked (and promoted) on Wednesday; Tuesday's coffee, the same price, still pending. */
    const coffees = (pending: Partial<DuplicateCandidate> = {}) => {
      const monday = bookedWithEntryReference('ER-MON', { amount: -0.8, bookedAt: mondayBookedAt, day: '2026-11-04', description: 'Cafe Central', merchant: 'Cafe Central', syncedAt: [Date.parse('2026-11-03T10:00:00Z'), mondayBookedAt] });
      const tuesday = row({ amount: -0.8, day: '2026-11-03', description: 'Cafe Central', enableBankingTransactionId: 'enable_banking:tuesday', merchant: 'Cafe Central', status: 'PENDING', syncedAt: [Date.parse('2026-11-03T18:00:00Z'), mondayBookedAt + 1000, mondayBookedAt + 6 * HOUR], ...pending });
      return { monday, tuesday };
    };

    const listedBesideMonday = (tuesday: Partial<DuplicateCandidate>) => {
      const coffee = coffees(tuesday);
      return { ...coffee, plan: planDuplicateRepair([coffee.monday, coffee.tuesday]) };
    };
    const tuesdayWritten = Date.parse('2026-11-03T18:00:00Z');

    it.each([
      ['refreshed by later syncs', [tuesdayWritten, mondayBookedAt + 6 * HOUR]],
      ['first written by the sync that booked Monday\'s, just before it', [mondayBookedAt - 2 * 60 * 1000]],
      ['written a sync earlier and refreshed by the sync that booked Monday\'s', [tuesdayWritten, mondayBookedAt - 60 * 1000]],
      ['refreshed by the sync that booked Monday\'s, just after it', [tuesdayWritten, mondayBookedAt + 1000]],
    ])('is never merged into it when %s: it may be a second purchase like the first', (_when, syncedAt) => {
      const { monday, plan, tuesday } = listedBesideMonday({ syncedAt });

      expect(plan).toEqual({ merges: [], review: [{ reason: 'pending_listed_beside_booked', transactionKeys: [monday.transactionKey, tuesday.transactionKey] }] });
    });

    it('never takes the booked row\'s identity when a person touched it, listed in the booking sync', () => {
      const { plan } = listedBesideMonday({ syncedAt: [tuesdayWritten, mondayBookedAt - 60 * 1000], touches: ['category', 'notes'] });

      expect(plan.merges).toEqual([]);
    });

    it('is merged when every sync that wrote it ran before the booking sync', () => {
      const { monday, plan, tuesday } = listedBesideMonday({ syncedAt: [tuesdayWritten, mondayBookedAt - 6 * HOUR] });

      expect(plan.merges).toEqual([{ identityFrom: monday.transactionKey, keep: monday.transactionKey, remove: [tuesday.transactionKey], shape: 'booked_beside_pending' }]);
    });
  });

  it('lists a pending whose booked version may have settled at another amount, without merging it', () => {
    const pending = pendingUnder('p-0', { amount: -50 });
    const booked = bookedWithEntryReference('ER-1', { amount: -45 });
    const unrelated = bookedWithEntryReference('ER-2', { amount: -12 });

    expect(planDuplicateRepair([pending, booked, unrelated])).toEqual({ merges: [], review: [{ reason: 'amount_differs', transactionKeys: [pending.transactionKey, booked.transactionKey] }] });
  });

  it('leaves two booked rows under two content hashes on one day for a look', () => {
    const one = row({ enableBankingTransactionId: 'enable_banking:abc' });
    const other = row({ enableBankingTransactionId: 'enable_banking:def' });

    expect(planDuplicateRepair([one, other])).toEqual({ merges: [], review: [{ reason: 'rows_unclear', transactionKeys: [one.transactionKey, other.transactionKey] }] });
  });

  it('leaves a pending that could be the pending of two booked purchases for a look', () => {
    const pending = pendingUnder('p-0', { day: '2026-11-01' });
    const monday = bookedWithEntryReference('ER-1', { day: '2026-11-02' });
    const tuesday = bookedWithEntryReference('ER-2', { day: '2026-11-03' });

    expect(planDuplicateRepair([pending, monday, tuesday])).toEqual({ merges: [], review: [{ reason: 'pending_matches_several', transactionKeys: [pending.transactionKey, monday.transactionKey, tuesday.transactionKey] }] });
  });

  it('merges a legacy transaction_id copy into a booked row whose entry_reference equals its transaction_id', () => {
    const legacy = bookedUnder('tx-old', { updatedAt: Date.parse('2026-12-01T00:00:00Z') });
    const stable = row({ enableBankingTransactionId: 'REF-1', entryReference: 'REF-1', externalTransactionId: 'REF-1', updatedAt: Date.parse('2026-11-03T00:00:00Z') });

    expect(idKindOf(stable)).toBe('entry_reference');
    expect(idKindOf(legacy)).toBe('transaction_id');
    expect(planDuplicateRepair([legacy, stable]).merges).toEqual([{ identityFrom: stable.transactionKey, keep: stable.transactionKey, remove: [legacy.transactionKey], shape: 'booked_twice' }]);
  });

  it('merges each booked purchase with its own pendings when two look alike on different days', () => {
    const mondayPending = pendingUnder('p-0', { day: '2026-11-01' });
    const monday = bookedWithEntryReference('ER-1', { day: '2026-11-01' });
    const fridayPending = pendingUnder('p-1', { day: '2026-11-06' });
    const friday = bookedWithEntryReference('ER-2', { day: '2026-11-07' });

    expect(planDuplicateRepair([mondayPending, monday, fridayPending, friday]).merges.map((merge) => [merge.keep, merge.remove])).toEqual([[monday.transactionKey, [mondayPending.transactionKey]], [friday.transactionKey, [fridayPending.transactionKey]]]);
  });

  describe('a booked row stored again by the first sync after a reconnect', () => {
    const OLD = 'enable_banking:' + 'a'.repeat(64);
    const NEW = 'enable_banking:' + 'b'.repeat(64);
    const reconnectAt = Date.parse('2026-11-20T10:00:00Z');
    /** The first sync after the reconnect wrote from 10:02 to 10:06, and stored rows dated back to October 1st. */
    const reconnect: ReconnectWindow = { at: reconnectAt, firstRunEnd: reconnectAt + 6 * 60 * 1000, firstRunOldestDay: '2026-10-01' };
    /** Every row stored under each hash, as the repair reads them (deleted ones and any status included): here, `rows` and `extra`. */
    const plan = (rows: DuplicateCandidate[], windows: ReconnectWindow[], extra: Record<string, number[]> = {}) => {
      const storedUnderHash = new Map<string, number[]>(Object.entries(extra));
      for (const one of rows) {
        const base = one.enableBankingTransactionId.replace(/:\d+$/, '');
        storedUnderHash.set(base, [...(storedUnderHash.get(base) ?? []), one.transactionKey]);
      }
      return planDuplicateRepair(rows, { storedUnderHash, windows });
    };
    const minutes = (n: number) => reconnectAt + n * 60 * 1000;
    /** A row the account's earlier identity stored, last written before the reconnect. */
    const before = (id: string, overrides: Partial<DuplicateCandidate> = {}) => row({ createdAt: minutes(-60 * 24 * 10), descriptionDirty: 'CAFE CENTRAL LISBOA', enableBankingTransactionId: id, syncedAt: [minutes(-60 * 24 * 10), minutes(-60 * 24 * 9)], updatedAt: minutes(-60 * 24 * 9), ...overrides });
    /** A row the first sync after the reconnect stored under the new identity. */
    const after = (id: string, overrides: Partial<DuplicateCandidate> = {}) => row({ createdAt: minutes(3), descriptionDirty: 'CAFE CENTRAL LISBOA', enableBankingTransactionId: id, syncedAt: [minutes(3), minutes(60 * 24)], updatedAt: minutes(60 * 24), ...overrides });

    it('merges the copy into the row the sync keys now, or into the one a person touched', () => {
      const old = before(OLD);
      const fresh = after(NEW);
      expect(plan([old, fresh], [reconnect])).toEqual({ merges: [{ identityFrom: fresh.transactionKey, keep: fresh.transactionKey, reconnectAt, remove: [old.transactionKey], shape: 'reconnect_copy' }], review: [] });

      const noted = before(OLD, { touches: ['notes'], updatedAt: minutes(60 * 48) });
      const copy = after(NEW);
      expect(plan([noted, copy], [reconnect]).merges).toEqual([{ identityFrom: copy.transactionKey, keep: noted.transactionKey, reconnectAt, remove: [copy.transactionKey], shape: 'reconnect_copy' }]);
    });

    it('pairs identical purchases one to one by their occurrence number', () => {
      const old0 = before(OLD); const old1 = before(`${OLD}:1`);
      const new0 = after(NEW); const new1 = after(`${NEW}:1`);

      const planned = plan([old0, old1, new1, new0], [reconnect]);
      expect(planned.review).toEqual([]);
      expect(planned.merges.map((merge) => [merge.keep, merge.remove, merge.shape])).toEqual([[new0.transactionKey, [old0.transactionKey], 'reconnect_copy'], [new1.transactionKey, [old1.transactionKey], 'reconnect_copy']]);
    });

    it('never merges identical purchases stored under one identity', () => {
      expect(plan([before(OLD), before(`${OLD}:1`)], [reconnect])).toEqual({ merges: [], review: [] });
      expect(plan([after(NEW), after(`${NEW}:1`)], [reconnect])).toEqual({ merges: [], review: [] });
    });

    it('never pairs two rows of one hash across a reconnect', () => {
      expect(plan([before(OLD), after(OLD)], [reconnect]).merges).toEqual([]);
    });

    it('leaves the rows for a look when the counts differ: a second purchase the first sync after the reconnect stored', () => {
      const old = before(OLD); const new0 = after(NEW); const new1 = after(`${NEW}:1`);

      expect(plan([old, new0, new1], [reconnect])).toEqual({ merges: [], review: [{ reason: 'rows_unclear', transactionKeys: [old.transactionKey, new0.transactionKey, new1.transactionKey] }] });
    });

    it.each([
      ['no reconnect lies between them', [], {}, {}],
      ['the older row was written by a sync after the reconnect', [reconnect], { syncedAt: [minutes(-60 * 24 * 10), minutes(60)] }, {}],
      ['the older row was booked by a sync after the reconnect', [reconnect], { bookedAt: minutes(60) }, {}],
      ['the newer row was stored by a later sync', [reconnect], {}, { createdAt: minutes(60 * 6), syncedAt: [minutes(60 * 6)] }],
      ['the descriptions differ', [reconnect], {}, { descriptionDirty: 'CAFE CENTRAL PORTO' }],
      ['the merchants differ', [reconnect], {}, { merchant: 'Pingo Doce Lisboa' }],
    ] as [string, ReconnectWindow[], Partial<DuplicateCandidate>, Partial<DuplicateCandidate>][])('leaves two rows under two content hashes for a look when %s', (_when, reconnects, oldOverrides, newOverrides) => {
      const old = before(OLD, oldOverrides);
      const fresh = after(NEW, newOverrides);

      expect(plan([old, fresh], reconnects).merges).toEqual([]);
    });

    it('leaves the rows for a look when another row is stored under either hash: deleted, pending or unlike them', () => {
      const old = before(OLD); const new0 = after(NEW); const new1 = after(`${NEW}:1`);

      // The second purchase the first sync after the reconnect stored, deleted since, still counts.
      expect(plan([old, new0], [reconnect], { [NEW]: [new1.transactionKey] })).toEqual({ merges: [], review: [{ reason: 'rows_unclear', transactionKeys: [old.transactionKey, new0.transactionKey] }] });
      expect(plan([old, new0], [reconnect], { [OLD]: [9999] }).merges).toEqual([]);
    });

    it.each([['2026-11-02', false], ['2026-10-31', false], ['2026-10-30', false], ['2026-10-29', true]])('proves the copies only when the first sync after the reconnect stored rows more than three days older: oldest %s', (oldest, merged) => {
      const old = before(OLD); const fresh = after(NEW);

      expect(plan([old, fresh], [{ ...reconnect, firstRunOldestDay: oldest }]).merges).toHaveLength(merged ? 1 : 0);
    });

    it('takes the reconnect that separates the rows, when the account was reconnected more than once', () => {
      const earlier: ReconnectWindow = { at: minutes(-60 * 24 * 5), firstRunEnd: minutes(-60 * 24 * 5 + 4), firstRunOldestDay: '2026-10-01' };
      const old = before(OLD, { createdAt: minutes(-60 * 24 * 10), syncedAt: [minutes(-60 * 24 * 10)] });
      const fresh = after(NEW, { createdAt: minutes(-60 * 24 * 5 + 2), syncedAt: [minutes(-60 * 24 * 5 + 2), minutes(60)] });

      expect(plan([old, fresh], [reconnect, earlier]).merges).toEqual([expect.objectContaining({ keep: fresh.transactionKey, reconnectAt: earlier.at, shape: 'reconnect_copy' })]);
    });
  });
});
