import { describe, expect, it } from 'vitest';

import { pairCertain, type SentRow, type StoredCopy } from '../card-date-correction';

const DAY = 24 * 60 * 60 * 1000;
const alike = (row: string, stored: string) => row.split('@')[0] === stored.split('@')[0];
const sent = (row: string, purchasedOn: number, bookedOn: number, id = `sent:${row}`): SentRow<string> => ({ bookedOn: bookedOn * DAY, id, purchasedOn: purchasedOn * DAY, row, window: { from: (purchasedOn - 5) * DAY, to: (bookedOn + 5) * DAY } });
const copy = (stored: string, day: number, id = `stored:${stored}`): StoredCopy<string> => ({ day: day * DAY, id, stored });
const pair = (rows: SentRow<string>[], copies: StoredCopy<string>[], byContent: (stored: string) => boolean = () => true) => Object.fromEntries(pairCertain(rows, copies, alike, byContent));

describe('pairCertain', () => {
  it('pairs by id however far apart the days are, but not when the id now names another transaction', () => {
    expect(pair([sent('fuel', 10, 40, 'a')], [copy('fuel', 90, 'a')])).toEqual({ fuel: 'fuel' });
    expect(pair([sent('fuel', 10, 40, 'a')], [copy('rent', 40, 'a')])).toEqual({});
  });

  it('pairs without an id on the day the bank booked it, though alike purchases are near', () => {
    expect(pair([sent('metro@1', 10, 12), sent('metro@2', 12, 14)], [copy('metro@a', 12), copy('metro@b', 14)])).toEqual({ 'metro@1': 'metro@a', 'metro@2': 'metro@b' });
  });

  it('pairs a row the bank has booked again on a later day when nothing else is like it', () => {
    expect(pair([sent('metro@1', 10, 60)], [copy('metro@a', 30)])).toEqual({ 'metro@1': 'metro@a' });
  });

  it('leaves alike purchases out when any of them could be either stored row', () => {
    // One sent, several stored on the day of the import: which of them it is cannot be told.
    expect(pair([sent('metro@1', 10, 30)], [copy('metro@a', 30), copy('metro@b', 30)])).toEqual({});
    // Two sent, one stored.
    expect(pair([sent('metro@1', 10, 30), sent('metro@2', 20, 30)], [copy('metro@a', 30)])).toEqual({});
  });

  it('pairs alike purchases in date order when as many are stored as were sent, whichever the bank lists first', () => {
    const oldest = sent('metro@1', 10, 60); const middle = sent('metro@2', 25, 60); const newest = sent('metro@3', 50, 60);
    const expected = { 'metro@1': 'metro@a', 'metro@2': 'metro@b', 'metro@3': 'metro@c' };
    // The first two were stored on the day of the import, in the bank's order.
    expect(pair([oldest, middle, newest], [copy('metro@a', 30), copy('metro@b', 30), copy('metro@c', 51)])).toEqual(expected);
    expect(pair([newest, middle, oldest], [copy('metro@b', 30), copy('metro@a', 30), copy('metro@c', 51)])).toEqual(expected);
  });

  it('pairs alike purchases with those stored on the day the bank booked them, not with one booked another day', () => {
    const rows = [sent('metro@1', 17, 20), sent('metro@2', 17, 21), sent('metro@3', 18, 20), sent('metro@4', 21, 21)];
    const stored = [copy('metro@a', 20), copy('metro@b', 21), copy('metro@c', 20), copy('metro@d', 21)];
    const expected = { 'metro@1': 'metro@a', 'metro@2': 'metro@b', 'metro@3': 'metro@c', 'metro@4': 'metro@d' };
    expect(pair(rows, stored)).toEqual(expected);
    expect(pair([...rows].reverse(), [...stored].reverse())).toEqual(expected);
  });

  it('knows a row an earlier correction has dated, though another alike was booked on that day', () => {
    const rows = [{ ...sent('metro@1', 17, 20), redatedIds: ['booked:20'] }, { ...sent('metro@2', 20, 23), redatedIds: ['booked:23'] }];
    const stored = [{ ...copy('metro@a', 17, 'booked:20'), unnumberedId: 'booked:20' }, { ...copy('metro@b', 20, 'booked:23:1'), unnumberedId: 'booked:23' }];
    expect(pair(rows, stored)).toEqual({ 'metro@1': 'metro@a', 'metro@2': 'metro@b' });
  });

  it('leaves the stored rows alone when only a purchase that may be new makes up the number', () => {
    // The bank no longer lists the oldest stored purchase, and lists one not stored yet.
    const known = [sent('metro@2', 25, 60), sent('metro@3', 50, 60)];
    const recent = { ...sent('metro@4', 59, 60), maybeNew: true };
    const stored = [copy('metro@a', 30), copy('metro@b', 31), copy('metro@c', 52)];
    expect(pair([...known, recent], stored)).toEqual({});
    // Nor does it take a stored row it is alone in fitting, unless it carries its id.
    expect(pair([recent], [copy('metro@a', 58)])).toEqual({});
    expect(pair([{ ...recent, id: 'a' }], [copy('metro@a', 58, 'a')])).toEqual({ 'metro@4': 'metro@a' });
    // The others are paired as if it were not there.
    expect(pair([...known, recent], stored.slice(1))).toEqual({ 'metro@2': 'metro@b', 'metro@3': 'metro@c' });
  });

  it('leaves alike purchases out when the bank has since booked one of them on a later day, and lists it after the other', () => {
    // Both were booked, and stored, on day 20: the older purchase first.
    const rows = [sent('metro@2', 19, 20), sent('metro@1', 14, 22)];
    expect(pair(rows, [copy('metro@a', 20), copy('metro@b', 20)])).toEqual({});
  });

  it('keeps a stored row with another id in its place between two alike but for the number in their id', () => {
    const blue = (stored: string, number: number) => ({ ...copy(stored, 20, number ? `blue:${number}` : 'blue'), number, unnumberedId: 'blue' });
    const rows = [sent('metro@1', 12, 20), sent('metro@2', 14, 20), sent('metro@3', 16, 20)];
    expect(pair(rows, [blue('metro@a', 0), copy('metro@b', 20, 'green'), blue('metro@c', 1)])).toEqual({ 'metro@1': 'metro@a', 'metro@2': 'metro@b', 'metro@3': 'metro@c' });
  });

  it('takes the order of stored rows alike but for the number in their id from that number', () => {
    const numbered = (stored: string, number: number) => ({ ...copy(stored, 20, `booked:20:${number}`), number, unnumberedId: 'booked:20' });
    expect(pair([sent('metro@1', 14, 20), sent('metro@2', 19, 20)], [numbered('metro@b', 1), numbered('metro@a', 0)])).toEqual({ 'metro@1': 'metro@a', 'metro@2': 'metro@b' });
  });

  it('leaves alike purchases out when the bank lists them in no order', () => {
    const rows = [sent('metro@2', 25, 60), sent('metro@1', 10, 60), sent('metro@3', 50, 60)];
    expect(pair(rows, [copy('metro@a', 30), copy('metro@b', 30), copy('metro@c', 30)])).toEqual({});
  });

  it('never pairs by content a stored row the bank names by its own reference', () => {
    expect(pair([sent('metro@1', 10, 12)], [copy('metro@a', 12)], () => false)).toEqual({});
  });
});
