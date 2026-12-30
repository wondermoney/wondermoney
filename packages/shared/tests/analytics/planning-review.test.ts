import { afterEach, expect, it, vi } from 'vitest';

import { ANALYTICS_EVENTS, analyticsEventProblems, planningReview } from '../../lib/analytics';

afterEach(() => vi.useRealTimers());

it.each(['goal_contribution', 'budget_overrun'] as const)('limits %s success to one current editor', nudge => {
  const send = vi.fn();
  const review = planningReview(nudge, send);
  review.show();
  expect(send).not.toHaveBeenCalled();
  const detach = review.attach();
  review.show();
  review.show();
  const cancelled = review.open();
  review.cancel();
  const stale = review.open();
  detach();
  review.attach();
  const replaced = review.open();
  const saved = review.open();
  cancelled();
  stale();
  replaced();
  expect(send.mock.calls.map(([, p]) => p.action)).toEqual(['shown', 'clicked', 'clicked', 'clicked', 'clicked']);
  saved();
  saved();
  review.open()();
  expect(send.mock.calls.filter(([, p]) => p.action === 'completed')).toEqual([
    ['in_app_nudge_interacted', { nudge, action: 'completed' }],
  ]);
  for (const [event, properties] of send.mock.calls) {
    for (const surface of ['web', 'mobile'] as const) {
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, properties)).toEqual([]);
      expect(analyticsEventProblems(ANALYTICS_EVENTS, surface, event, { ...properties, amount: 1 })).not.toEqual([]);
    }
  }
});

it('ends attribution at transaction navigation, dismissal, period and time limits', () => {
  vi.useFakeTimers({ now: Date.parse('2026-01-03T00:00Z') });
  const send = vi.fn();
  const review = planningReview('budget_overrun', send);
  review.attach();
  const old = review.open();
  review.transactions();
  old();
  const expired = review.open(Date.now() + 10);
  vi.advanceTimersByTime(10);
  expired();
  const late = review.open();
  vi.advanceTimersByTime(30 * 60_000);
  late();
  const hidden = review.open();
  review.dismiss();
  hidden();
  expect(send.mock.calls.map(([, p]) => p.choice ?? p.action)).toEqual([
    'shown', 'plan', 'transactions', 'plan', 'plan', 'plan', 'dismissed',
  ]);
});
