import { describe, expect, it } from 'vitest';

import { BankWait } from '@entity/Transaction';

import { bankWaitStateOf } from '../bank-wait';

describe('how an entry stands with the bank\'s balance on a day', () => {
  const now = new Date('2026-07-10T22:30:00.000Z');
  const unanswered = (transactionDate: string) => ({ bankWait: BankWait.UNANSWERED, transactionDate: new Date(transactionDate) });

  it.each([
    ['2026-07-11T00:00:00.000Z', 'upcoming'],
    ['2026-07-10T00:00:00.000Z', 'waiting'],
    ['2026-07-04T00:00:00.000Z', 'waiting'],
    ['2026-07-03T00:00:00.000Z', 'not_sent'],
    ['2025-07-10T00:00:00.000Z', 'not_sent'],
  ])('dated %s it is %s', (date, state) => {
    expect(bankWaitStateOf(unanswered(date), { now })).toBe(state);
  });

  it('counts the days on the viewer\'s calendar', () => {
    // Already the 11th in Helsinki.
    const helsinki = { now, timeZone: 'Europe/Helsinki' };
    expect(bankWaitStateOf(unanswered('2026-07-11T00:00:00.000Z'), helsinki)).toBe('waiting');
    expect(bankWaitStateOf(unanswered('2026-07-04T00:00:00.000Z'), helsinki)).toBe('not_sent');
    // An entry with a time is dated by its instant: the evening of the 10th in Lisbon, the 11th in Helsinki.
    expect(bankWaitStateOf(unanswered('2026-07-10T21:45:00.000Z'), helsinki)).toBe('waiting');
    expect(bankWaitStateOf(unanswered('2026-07-10T21:45:00.000Z'), { now: new Date('2026-07-10T20:30:00.000Z'), timeZone: 'Europe/Helsinki' })).toBe('upcoming');
  });

  it('says a person\'s answer whatever the day, and nothing of a transaction that never waits', () => {
    expect(bankWaitStateOf({ bankWait: BankWait.IN_BALANCE, transactionDate: new Date('2020-01-01') }, { now })).toBe('in_balance');
    expect(bankWaitStateOf({ bankWait: null, transactionDate: new Date('2026-07-10') }, { now })).toBeNull();
    expect(bankWaitStateOf({ transactionDate: new Date('2026-07-10') }, { now })).toBeNull();
  });
});
