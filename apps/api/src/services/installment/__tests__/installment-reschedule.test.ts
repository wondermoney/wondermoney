import { describe, expect, it } from 'vitest';

import { type CreditCardCycle, statementForDate } from '@service/account/credit-card-cycle';

import { buildInstallmentSchedule, type InstallmentDates, rescheduleInstallments } from '../installment-schedule';

const DAY_MS = 86_400_000;
const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
const iso = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const shown = (rows: readonly InstallmentDates[]) => rows.map((row) => [iso(row.scheduledDate), iso(row.statementDate), iso(row.dueDate)]);
const cycle = (statementCloseDay: number, paymentDueDay: number): CreditCardCycle => ({ paymentDueDay, statementCloseDay });

function schedule(on: CreditCardCycle, purchase: string, installmentCount: number): InstallmentDates[] {
  return buildInstallmentSchedule({ cycle: on, installmentCount, purchaseDate: utc(purchase), totalAmount: 1200 })
    .map(({ dueDate, scheduledDate, statementDate }) => ({ dueDate, scheduledDate, statementDate }));
}

/** Change the cycle on `today`: installments on a statement closed before it, or in `paid`, are kept. */
function change(rows: readonly InstallmentDates[], to: CreditCardCycle, purchase: string, today: string, paid: readonly number[] = []): InstallmentDates[] {
  return rescheduleInstallments({ cycle: to, installments: rows.map((row, index) => ({ ...row, kept: isKept(row, index, today, paid) })), purchaseDate: utc(purchase) });
}

const same = (a: InstallmentDates | undefined, b: InstallmentDates | undefined) => JSON.stringify(a) === JSON.stringify(b);
const isBefore = (a: InstallmentDates | undefined, b: InstallmentDates) => a !== undefined && a.scheduledDate < b.scheduledDate && (a.statementDate ?? 0) < (b.statementDate ?? 0);
const isKept = (row: InstallmentDates, index: number, today: string, paid: readonly number[]) => paid.includes(index + 1) || (row.statementDate !== null && row.statementDate < utc(today));

describe('an installment schedule after the card’s cycle changes', () => {
  it.each([
    { case: 'to an earlier close', from: cycle(20, 10), purchase: '2026-03-10', to: cycle(5, 25) },
    { case: 'to a later close', from: cycle(5, 25), purchase: '2026-03-10', to: cycle(20, 10) },
    { case: 'of the due day only', from: cycle(5, 25), purchase: '2026-03-10', to: cycle(5, 3) },
    { case: 'to a close on the 31st, over months of 28 to 31 days', from: cycle(15, 5), purchase: '2027-01-31', to: cycle(31, 10) },
    { case: 'to a close on the 30th, over a leap February', from: cycle(15, 5), purchase: '2028-01-30', to: cycle(30, 31) },
    { case: 'to a close on the 29th', from: cycle(31, 29), purchase: '2027-01-29', to: cycle(29, 30) },
    { case: 'over a year’s end', from: cycle(5, 20), purchase: '2026-11-20', to: cycle(25, 15) },
  ])('gives the dates of the same purchase entered after a change $case', ({ from, purchase, to }) => {
    const after = change(schedule(from, purchase, 6), to, purchase, purchase);

    expect(shown(after)).toEqual(shown(schedule(to, purchase, 6)));
    expect(shown(change(after, from, purchase, purchase))).toEqual(shown(schedule(from, purchase, 6)));
  });

  it('continues on the following statements when the new cycle puts the next one on a closed statement', () => {
    // Closing on the 30th, 31 January is on February's statement; closing on the 31st, on January's.
    const before = schedule(cycle(30, 10), '2027-01-31', 4);
    expect(before.map((row) => iso(row.statementDate))).toEqual(['2027-02-28', '2027-03-30', '2027-04-30', '2027-05-30']);

    const after = change(before, cycle(31, 10), '2027-01-31', '2027-03-02');

    expect(shown(after)).toEqual([
      ['2027-01-31', '2027-02-28', '2027-03-10'],
      ['2027-03-01', '2027-03-31', '2027-04-10'],
      ['2027-04-01', '2027-04-30', '2027-05-10'],
      ['2027-05-01', '2027-05-31', '2027-06-10'],
    ]);
  });

  it('never puts the next one on the new statement that counts the day of a closed one', () => {
    // The second statement closed on 30 March; on the new cycle its installment's day is in the one closing on 31 March.
    const after = change(schedule(cycle(30, 10), '2027-01-31', 4), cycle(31, 10), '2027-01-31', '2027-03-31');

    expect(after.map((row) => iso(row.statementDate))).toEqual(['2027-02-28', '2027-03-30', '2027-04-30', '2027-05-31']);
  });

  it('leaves an open installment where it is when the new cycle would put it on a later paid one’s statement', () => {
    const before = schedule(cycle(31, 10), '2027-01-31', 3);

    const after = change(before, cycle(30, 10), '2027-01-31', '2027-01-31', [2]);

    expect(after.map((row) => iso(row.statementDate))).toEqual(['2027-01-31', '2027-02-28', '2027-04-30']);
  });

  it('dates the open ones monthly around the kept ones without a cycle, in order', () => {
    const monthly = (day: string) => ({ dueDate: null, scheduledDate: utc(day), statementDate: null });
    const rows = ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'].map((day, index) => ({ ...monthly(day), kept: index === 1 }));

    const later = rescheduleInstallments({ cycle: null, installments: [...rows, null], purchaseDate: utc('2027-03-05') });
    const earlier = rescheduleInstallments({ cycle: null, installments: [...rows, null], purchaseDate: utc('2026-11-20') });

    expect(later.map((row) => iso(row.scheduledDate))).toEqual(['2027-01-31', '2027-02-28', '2027-05-05', '2027-06-05', '2027-07-05']);
    expect(earlier.map((row) => iso(row.scheduledDate))).toEqual(['2026-11-20', '2027-02-28', '2027-03-20', '2027-04-20', '2027-05-20']);
  });

  it('holds its rules over random purchases, cycles, days and payments', () => {
    let seed = 1756;
    const random = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    const anyDay = () => [1, 5, 15, 27, 28, 29, 30, 31][random(8)] ?? 1;
    const seen = { fresh: 0, moved: 0 };
    const broken: string[] = [];
    for (let run = 0; run < 4_000; run += 1) {
      const purchase = iso(new Date(utc('2026-10-01').getTime() + random(1_000) * DAY_MS)) ?? '';
      const count = 2 + random(12);
      let rows = schedule(cycle(anyDay(), anyDay()), purchase, count);
      let today = purchase;
      const paid = Array.from({ length: count }, (_, index) => index + 1).filter(() => random(6) === 0);
      for (let step = 0; step < 3; step += 1) {
        today = iso(new Date(utc(today).getTime() + random(90) * DAY_MS)) ?? '';
        const on = cycle(anyDay(), anyDay());
        const after = change(rows, on, purchase, today, paid);
        const fresh = schedule(on, purchase, count);
        const kept = rows.map((row, index) => isKept(row, index, today, paid));
        const rules = {
          'every installment is still there': after.length === count,
          'kept installments keep their dates': after.every((row, index) => !kept[index] || same(row, rows[index])),
          'one per statement, in order': after.every((row, index) => index === 0 || isBefore(after[index - 1], row)),
          'only a kept installment moves one off the fresh dates': kept.includes(true) || after.every((row, index) => same(row, fresh[index])),
          // The statement Home counts the installment's day in, and no other installment ahead of it.
          'a new date is on its own statement of the new cycle': after.every((row, index) => {
            if (same(row, rows[index])) return true;
            const own = statementForDate(on, row.scheduledDate);
            const ahead = after[index - 1];
            return iso(row.statementDate) === iso(own.periodEnd) && iso(row.dueDate) === iso(own.dueDate) && (!ahead || ahead.scheduledDate < own.periodStart);
          }),
        };
        for (const [rule, holds] of Object.entries(rules)) {
          if (!holds) broken.push(JSON.stringify({ after: shown(after), before: shown(rows), on, paid, purchase, rule, today }));
        }
        for (const [index, row] of after.entries()) if (!kept[index]) seen[same(row, fresh[index]) ? 'fresh' : 'moved'] += 1;
        rows = after;
      }
    }

    expect(broken.slice(0, 3)).toEqual([]);
    expect(seen.moved).toBeGreaterThan(0);
    expect(seen.fresh).toBeGreaterThan(seen.moved * 5);
  });
});
