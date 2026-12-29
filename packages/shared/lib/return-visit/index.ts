/** One local record, replaced on each signed-in visit. Never use email or analytics activity. */
export const VISIT_KEY = 'wondermoney.review.visit';
const ABSENCE = 30 * 24 * 60 * 60 * 1000;

type Storage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function recordVisit(storage: Storage, scope: string, now: number): boolean {
  if (!scope) return false;
  try {
    const previous = storage.getItem(VISIT_KEY);
    // Consume this return even if Home has nothing to suggest, or a deep link takes priority.
    storage.setItem(VISIT_KEY, JSON.stringify({ scope, at: now }));
    if (!previous) return false;
    const visit = JSON.parse(previous) as { scope?: unknown; at?: unknown } | null;
    const at = visit?.at;
    return visit?.scope === scope && typeof at === 'number' && Number.isSafeInteger(at) && at > 0 && now - at >= ABSENCE;
  } catch {
    // A blocked write would let the same visit qualify again.
    return false;
  }
}

export type ReviewAction = 'shown' | 'dismissed' | 'clicked' | 'completed';
export type VisitRoute = 'home' | 'review' | 'other';

/** Lives only in the signed-in shell. A successful review counts once, on the linked screen. */
export class ReturnVisit {
  private route: VisitRoute | null = null;
  private shown = false;
  private following = false;
  private offeredAt: number | null = null;
  private listeners = new Set<() => void>();

  constructor(
    private readonly storage: Storage,
    private readonly scope: string,
    private readonly track: (action: ReviewAction) => void,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.offeredAt;

  private offer(at: number | null) {
    this.offeredAt = at;
    this.listeners.forEach((listener) => listener());
  }

  open(route: VisitRoute, now = Date.now()) {
    if (this.route === route) return;
    const arriving = this.route === null;
    this.route = route;
    this.shown = false;
    if (route !== 'review') this.following = false;
    const returning = recordVisit(this.storage, this.scope, now);
    this.offer(arriving && returning && route === 'home' ? now : null);
  }

  close() {
    this.route = null;
    this.following = false;
    this.offer(null);
  }

  show() {
    if (!this.offeredAt || this.shown) return;
    this.shown = true;
    this.track('shown');
  }

  stop(action?: 'clicked' | 'dismissed') {
    if (!this.offeredAt) return;
    this.offer(null);
    this.following = action === 'clicked';
    if (action) this.track(action);
  }

  complete() {
    if (!this.listeners.size || !this.following || this.route !== 'review') return;
    this.following = false;
    this.track('completed');
  }
}
