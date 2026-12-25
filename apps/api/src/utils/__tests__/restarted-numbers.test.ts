import { describe, expect, it } from 'vitest';

import { areNumbersRestarted } from '../restarted-numbers';

type Fact = [number: string, day: string, name: string, amount: string];
const facts = (...rows: Fact[]) => rows.map(([number, day, name, amount]) => ({ amounts: [amount], day: `2026-${day}`, name, number }));
const areRestarted = (rows: Fact[], stored: Fact[]) => areNumbersRestarted(facts(...rows), facts(...stored), (row, item) => row.name === item.name);

const RENT: Fact = ['1', '03-02', 'Rent', '-800'];
const CAFE: Fact = ['2', '03-05', 'Cafe', '-3.5'];
const HOTEL: Fact = ['3', '03-06', 'Hotel', '-100'];
const as = (number: string, [, ...rest]: Fact): Fact => [number, ...rest];

describe('areNumbersRestarted', () => {
  it.each<[string, Fact[], Fact[]]>([
    ['nothing is stored', [RENT, CAFE], []],
    ['every number agrees', [RENT, CAFE, HOTEL], [RENT, CAFE, HOTEL]],
    ['one row has changed whole beside others that agree', [RENT, CAFE, ['3', '03-08', 'Grand', '-120']], [RENT, CAFE, HOTEL]],
    ['one row has changed whole and is alone', [['3', '03-08', 'Grand', '-120']], [HOTEL]],
    ['every row was booked days later under its name', [['1', '03-04', 'Rent', '-801'], ['2', '03-07', 'Cafe', '-3.6']], [RENT, CAFE]],
    ['a row equal to a stored one has a new number', [as('9', CAFE)], [CAFE]],
    ['a row changed on its day beside a new one like it was', [['3', '03-06', 'Grand', '-120'], as('4', HOTEL)], [HOTEL]],
  ])('takes the numbers for the bank\'s own when %s', (_when, rows, stored) => {
    expect(areRestarted(rows, stored)).toBe(false);
  });

  it.each<[string, Fact[], Fact[]]>([
    ['two rows share nothing with what their numbers are stored for', [['1', '04-07', 'Books', '-24'], ['2', '04-19', 'Train', '-41']], [RENT, CAFE]],
    ['the same names and amounts come a month later', [['1', '04-02', 'Rent', '-800'], ['2', '04-05', 'Cafe', '-3.5']], [RENT, CAFE]],
    ['stored rows moved up', [RENT, as('2', HOTEL)], [RENT, CAFE, HOTEL]],
    ['a new row took the number of a stored one that moved down', [['1', '03-09', 'Books', '-24'], as('2', RENT)], [RENT]],
    ['two rows of one day changed places', [['1', '03-02', 'Cafe', '-3'], ['2', '03-02', 'Rent', '-800']], [RENT, ['2', '03-02', 'Cafe', '-3']]],
  ])('finds them started again when %s', (_when, rows, stored) => {
    expect(areRestarted(rows, stored)).toBe(true);
  });
});
