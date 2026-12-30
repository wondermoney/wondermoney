import { afterEach, expect, it, vi } from 'vitest';

import { inspectionExposure } from '../../lib/analytics';

afterEach(() => { vi.useRealTimers(); });

it.each(['forecast_shortfall', 'recurring_change'] as const)('scopes %s to one display and a current opening', nudge => {
  const send = vi.fn();
  const offer = inspectionExposure(nudge, send);
  expect(send).not.toHaveBeenCalled();
  offer.show();
  offer.show();
  const cancelled = offer.request();
  offer.request();
  offer.close();
  const retry = offer.request();
  cancelled?.();
  expect(send).toHaveBeenCalledTimes(3);
  retry?.();
  retry?.();
  offer.close();
  offer.request()?.();
  offer.dismiss();
  offer.dismiss();
  offer.request()?.();
  expect(send.mock.calls).toEqual(['shown', 'clicked', 'clicked', 'completed', 'clicked', 'dismissed']
    .map(action => ['in_app_nudge_interacted', { nudge, action }]));
});

it('ignores late presentations, expired forecasts and dismissal before presentation', () => {
  vi.useFakeTimers();
  const send = vi.fn();
  const offer = inspectionExposure('forecast_shortfall', send, Date.now() + 31_000);
  const late = offer.request();
  vi.advanceTimersByTime(30_000);
  late?.();
  offer.close();
  const stale = offer.request();
  vi.advanceTimersByTime(1_000);
  stale?.();
  offer.dismiss();
  const other = inspectionExposure('recurring_change', send);
  const abandoned = other.request();
  other.dismiss();
  abandoned?.();
  expect(send.mock.calls.map(([, event]) => event.action))
    .toEqual(['shown', 'clicked', 'clicked', 'shown', 'clicked', 'dismissed']);
});
