import { describe, expect, it } from 'vitest';

import { markRecordedZeroMonths } from '../recorded-zero-months';

type State = 'gap' | 'nothing' | 'recorded zero' | 'recorded zero and gap' | 'whole';
const STATES: State[] = ['gap', 'nothing', 'recorded zero', 'recorded zero and gap', 'whole'];

interface Point { date: string; isComplete: boolean; totalNetWorth: null | number }

/** How the report and the installed mobile apps close a month: the last complete point, else the last known in part. */
function close(points: Point[]) {
  const kept = points.findLast((point) => point.isComplete) ?? points.findLast((point) => point.totalNetWorth !== null);
  return kept && { isComplete: points.at(-1)?.isComplete, netWorth: kept.totalNetWorth };
}

const pointsOf = (states: State[], month = '2026-09') => states.map((state, index) => ({
  closesOnRecordedZero: state === 'recorded zero',
  point: { date: `${month}-0${index + 1}`, isComplete: state === 'whole', totalNetWorth: state === 'nothing' ? null : index + 1 },
}));

const months = (length: number): State[][] => length === 0 ? [[]] : months(length - 1).flatMap((states) => STATES.map((state) => [...states, state]));

describe('markRecordedZeroMonths', () => {
  it('closes every month on the amount it closed on while a recorded zero counted as a value', () => {
    for (const states of [1, 2, 3, 4, 5].flatMap(months)) {
      const recorded = pointsOf(states);
      const before = close(recorded.map(({ closesOnRecordedZero, point }) => ({ ...point, isComplete: point.isComplete || closesOnRecordedZero })));
      const isWhole = states.at(-1) === 'whole';
      expect({ close: close(markRecordedZeroMonths(recorded)), states }).toEqual({ close: before && { ...before, isComplete: isWhole }, states });
    }
  });

  it('leaves the other months, and their days, as they are', () => {
    const july = pointsOf(['whole', 'gap'], '2026-07');
    const august = pointsOf(['recorded zero', 'whole'], '2026-08');
    const marked = markRecordedZeroMonths([...july, ...august, ...pointsOf(['whole', 'recorded zero'])]);
    expect(marked.map((point) => point.isComplete)).toEqual([true, false, false, true, false, false]);
  });
});
