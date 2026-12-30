import type { AnalyticsInAppNudgeAction } from './catalogue';

export type Inspection = 'forecast_shortfall' | 'recurring_change';

type Send = (event: 'in_app_nudge_interacted', properties: {
  nudge: Inspection;
  action: AnalyticsInAppNudgeAction;
}) => void;

/** One eligible offer. The returned callback belongs only to that particular opening. */
export function inspectionExposure(nudge: Inspection, send: Send, expiresAt = Infinity) {
  let shown = false;
  let dismissed = false;
  let completed = false;
  let pending: (() => void) | undefined;

  function record(action: AnalyticsInAppNudgeAction) {
    send('in_app_nudge_interacted', { nudge, action });
  }

  function show() {
    if (dismissed || Date.now() >= expiresAt) return false;
    if (!shown) {
      shown = true;
      record('shown');
    }
    return true;
  }

  return {
    show,
    request() {
      // A direct press also proves visibility and can beat the viewport callback.
      if (pending || !show()) return;
      record('clicked');
      const until = Math.min(expiresAt, Date.now() + 30_000);
      const inspect = () => {
        if (pending !== inspect || completed || Date.now() >= until) return;
        completed = true;
        record('completed');
      };
      pending = inspect;
      return inspect;
    },
    close() {
      pending = undefined;
    },
    dismiss() {
      if (!show()) return;
      pending = undefined;
      dismissed = true;
      record('dismissed');
    },
  };
}
