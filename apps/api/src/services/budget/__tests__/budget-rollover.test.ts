import { describe, expect, it } from 'vitest';

import { computeRollover, type RolloverMonthInput } from '../budget-rollover';

const month = (year: number, monthNumber: number, overrides: Partial<RolloverMonthInput> = {}): RolloverMonthInput => ({
  adjustment: 0,
  budgeted: 100,
  month: monthNumber,
  rolloverEnabled: true,
  spendingComplete: true,
  spent: 0,
  year,
  ...overrides,
});

const carry = { carryOverspend: true };

/*
 * With rollover on, a month's available amount is its budget plus what the month before left
 * over, positive or negative: available(n) = budgeted(n) + carry(n), carry(n+1) = available(n) - spent(n).
 */
describe('budget rollover', () => {
  it('adds last month\'s surplus to this month', () => {
    const [, august] = computeRollover([month(2026, 7, { spent: 60 }), month(2026, 8)], carry);

    expect(august).toMatchObject({ available: 140, rolledOver: 40 });
  });

  it('takes last month\'s overspend off this month', () => {
    const [, august] = computeRollover([month(2026, 7, { spent: 125 }), month(2026, 8)], carry);

    expect(august).toMatchObject({ available: 75, rolledOver: -25 });
  });

  it('keeps carrying through a chain of months', () => {
    const results = computeRollover([month(2026, 7, { spent: 60 }), month(2026, 8, { spent: 200 }), month(2026, 9, { budgeted: 50 })], carry);

    // July leaves 40; August has 140 and spends 200, leaving -60; September has 50 - 60.
    expect(results.map((result) => [result.rolledOver, result.available])).toEqual([[0, 100], [40, 140], [-60, -10]]);
  });

  it('carries nothing into the first month of a chain', () => {
    const [july] = computeRollover([month(2026, 7, { spent: 30 })], carry);

    expect(july).toMatchObject({ available: 100, rolledOver: 0 });
  });

  it('crosses December into January', () => {
    const [, january] = computeRollover([month(2026, 12, { spent: 90 }), month(2027, 1)], carry);

    expect(january).toMatchObject({ available: 110, rolledOver: 10, year: 2027 });
  });

  it('stops carrying from the month rollover is turned off, and starts afresh after it', () => {
    const results = computeRollover([
      month(2026, 7, { spent: 60 }),
      month(2026, 8, { rolloverEnabled: false, spent: 20 }),
      month(2026, 9, { spent: 10 }),
      month(2026, 10),
    ], carry);

    expect(results.map((result) => result.rolledOver)).toEqual([0, 0, 0, 90]);
    expect(results[1]).toMatchObject({ available: 100 });
  });

  it('breaks the chain at a month with no budget row', () => {
    const results = computeRollover([month(2026, 7, { spent: 60 }), month(2026, 9)], carry);

    expect(results.map((result) => result.rolledOver)).toEqual([0, 0]);
  });

  it('carries a refund-only month (no spending) as an untouched budget', () => {
    // Budget spending is floored at zero, so a month of refunds spent nothing.
    const [, august] = computeRollover([month(2026, 7, { spent: 0 }), month(2026, 8)], carry);

    expect(august).toMatchObject({ available: 200, rolledOver: 100 });
  });

  it('drops overspend when the budget does not carry it, but still carries surplus', () => {
    const capped = { carryOverspend: false };
    const results = computeRollover([month(2026, 7, { spent: 160 }), month(2026, 8, { spent: 70 }), month(2026, 9)], capped);

    expect(results.map((result) => [result.rolledOver, result.available])).toEqual([[0, 100], [0, 100], [30, 130]]);
  });

  it('says what it dropped: the overspend of the month before, and nothing when the next month would not get it anyway', () => {
    const months = [month(2026, 7, { adjustment: 10, spent: 160 }), month(2026, 8, { spent: 100 }), month(2026, 9, { spent: 130 }), month(2026, 10, { rolloverEnabled: false }), month(2026, 11, { spent: 130 })];

    // July had 110 and spent 160. September's overspend ends with its run: October has rollover off.
    expect(computeRollover(months, { carryOverspend: false }).map((result) => result.droppedOverspending)).toEqual([0, 50, 0, 0, 0]);
    expect(computeRollover(months, carry).map((result) => result.droppedOverspending)).toEqual([0, 0, 0, 0, 0]);
  });

  it('carries exact decimal amounts', () => {
    const [, august] = computeRollover([month(2026, 7, { budgeted: 0.3, spent: 0.1 }), month(2026, 8, { budgeted: 0.1 })], carry);

    expect(august).toMatchObject({ available: 0.3, rolledOver: 0.2 });
  });

  it('flags a carried amount that rests on a month with spending it could not convert, until the chain breaks', () => {
    const results = computeRollover([
      month(2026, 6),
      month(2026, 7, { spendingComplete: false, spent: 60 }),
      month(2026, 8),
      month(2026, 9),
      month(2026, 10, { rolloverEnabled: false }),
      month(2026, 11),
    ], carry);

    // The known spending is carried; every month the July carry reaches is flagged.
    expect(results.map((result) => result.rolledOverIncomplete)).toEqual([false, false, true, true, false, false]);
    expect(results[2]).toMatchObject({ rolledOver: 140 });
  });

  it('orders months itself', () => {
    const results = computeRollover([month(2026, 8), month(2026, 7, { spent: 60 })], carry);

    expect(results.map((result) => [result.month, result.rolledOver])).toEqual([[7, 0], [8, 40]]);
  });

  it('starts from an adjustment and carries what is left of it, without repeating it', () => {
    const results = computeRollover([
      month(2026, 7, { adjustment: 400, budgeted: 50 }),
      month(2026, 8, { budgeted: 50 }),
      month(2026, 9, { budgeted: 50 }),
    ], carry);

    expect(results.map((result) => [result.rolledOver, result.adjustment, result.available])).toEqual([[0, 400, 450], [450, 0, 500], [500, 0, 550]]);
  });

  it('adds an adjustment to the amount carried in, and keeps the two apart', () => {
    const [, august] = computeRollover([month(2026, 7, { spent: 60 }), month(2026, 8, { adjustment: 25 })], carry);

    expect(august).toMatchObject({ adjustment: 25, available: 165, rolledOver: 40 });
  });

  it('takes a negative adjustment off the month and off what it carries on', () => {
    const [july, august] = computeRollover([month(2026, 7, { adjustment: -30, spent: 50 }), month(2026, 8)], carry);

    expect(july).toMatchObject({ adjustment: -30, available: 70, rolledOver: 0 });
    expect(august).toMatchObject({ available: 120, rolledOver: 20 });
  });

  it('counts an adjustment against overspending, carried on or not', () => {
    const months = [month(2026, 7, { adjustment: 20, spent: 150 }), month(2026, 8, { adjustment: 10 })];

    // July may spend 120 and spends 150.
    expect(computeRollover(months, carry)[1]).toMatchObject({ adjustment: 10, available: 80, rolledOver: -30 });
    expect(computeRollover(months, { carryOverspend: false })[1]).toMatchObject({ adjustment: 10, available: 110, rolledOver: 0 });
  });

  it('carries what is left of a December adjustment into January', () => {
    const [, january] = computeRollover([month(2026, 12, { adjustment: 400, spent: 90 }), month(2027, 1)], carry);

    expect(january).toMatchObject({ adjustment: 0, available: 510, rolledOver: 410, year: 2027 });
  });

  it('loses an adjustment at a gap between months, as it does anything left over', () => {
    const results = computeRollover([month(2026, 7, { adjustment: 400 }), month(2026, 9)], carry);

    expect(results[1]).toMatchObject({ adjustment: 0, available: 100, rolledOver: 0 });
  });

  it('ignores an adjustment on a month with rollover off', () => {
    const results = computeRollover([month(2026, 7, { adjustment: 400, rolloverEnabled: false }), month(2026, 8)], carry);

    expect(results.map((result) => [result.rolledOver, result.adjustment, result.available])).toEqual([[0, 0, 100], [0, 0, 100]]);
  });

  it('adds adjustments exactly', () => {
    const [july] = computeRollover([month(2026, 7, { adjustment: 0.2, budgeted: 0.1 })], carry);

    expect(july).toMatchObject({ available: 0.3 });
  });
});
