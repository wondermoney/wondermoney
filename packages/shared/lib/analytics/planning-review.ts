import type { AnalyticsEventProperties } from './catalogue';

type Interaction = AnalyticsEventProperties<'in_app_nudge_interacted'>;
export type PlanningNudge = 'budget_overrun' | 'goal_contribution';
type Send = (event: 'in_app_nudge_interacted', properties: Interaction) => void;

/** One displayed review. Only its editor gets a success callback, valid for that opening alone. */
export function planningReview(nudge: PlanningNudge, send: Send) {
  let active = false;
  let shown = false;
  let completed = false;
  let current: symbol | undefined;

  function record(action: Interaction['action'], choice?: 'plan' | 'transactions') {
    try {
      send('in_app_nudge_interacted', choice ? { nudge, action, choice } : { nudge, action });
    } catch {
      // Analytics must never interrupt a navigation, save or dismissal.
    }
  }

  function show() {
    if (!active || shown) return;
    shown = true;
    record('shown');
  }

  function cancel() {
    current = undefined;
  }

  return {
    attach() {
      active = true;
      return () => {
        active = false;
        cancel();
      };
    },
    show,
    cancel,
    dismiss() {
      if (!active) return;
      show();
      cancel();
      record('dismissed');
    },
    transactions() {
      if (!active || nudge !== 'budget_overrun') return;
      show();
      cancel();
      record('clicked', 'transactions');
    },
    open(expiresAt?: number) {
      const attempt = Symbol();
      const start = Date.now();
      const date = new Date(start);
      const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
      const end = Math.min(expiresAt ?? nextMonth, start + 30 * 60_000);
      if (active && start < end) {
        // A direct press can arrive before the first viewport observation.
        show();
        current = attempt;
        record('clicked', nudge === 'budget_overrun' ? 'plan' : undefined);
      }
      return () => {
        const now = Date.now();
        if (!active || completed || current !== attempt || now < start || now >= end) return;
        completed = true;
        record('completed');
      };
    },
  };
}
