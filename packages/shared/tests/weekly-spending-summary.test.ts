import { describe, expect, it } from 'vitest';

import { reviewHistory, reviewMondays, reviewMonth, type WeekEntry, type WeekOverview } from '../lib/first-answer';

describe('the weekly spending calendar on both clients', () => {
  const first: WeekEntry = { from: '2025-12-29', ref: 'a', revision: '1', status: 'finished', to: '2026-01-04' };
  const skipped: WeekEntry = { from: '2026-01-05', ref: 'b', revision: '2', status: 'skipped', to: '2026-01-11' };
  const ready: WeekEntry = { from: '2026-01-19', ref: 'c', revision: '3', status: 'ready', to: '2026-01-25' };
  const january: WeekOverview = { completed: 1, current: ready, history: [skipped, first], month: '2026-01', started: true };

  it('uses the Monday a review opens, with no marker for an inactive week', () => {
    expect(reviewMonth('en-US', january.month)).toBe('January 2026');
    expect(reviewMondays(january, 'en-US')).toEqual([
      { label: 'Jan 5', ref: 'a', status: 'finished' },
      { label: 'Jan 12', ref: 'b', status: 'skipped' },
      { label: 'Jan 26', ref: 'c', status: 'ready' },
    ]);
  });

  it('renders the current decision once and retains older history when the month changes', () => {
    const finished = { ...ready, status: 'finished' as const };
    const page = { ...january, completed: 2, current: finished, history: [finished, ...january.history] };
    expect(reviewMondays(page, 'en-US').map(day => day.ref)).toEqual(['a', 'b', 'c']);
    const february = { ...page, month: '2026-02', current: undefined, completed: 0 };
    expect(reviewMondays(february, 'en-US')).toEqual([]);
    expect(reviewHistory([february])).toEqual([finished, skipped, first]);
  });

  it('prefers the newest decision when two pages overlap', () => {
    const older = { ...january, history: [{ ...skipped, status: 'finished' as const }, first] };
    expect(reviewHistory([{ ...january, history: [skipped] }, older])).toEqual([skipped, first]);
  });
});
