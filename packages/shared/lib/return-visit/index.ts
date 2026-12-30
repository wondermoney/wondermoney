/** One local record, replaced on each signed-in visit. Never use email or analytics activity. */
export const VISIT_KEY = 'wondermoney.review.visit';
const ABSENCE = 30 * 24 * 60 * 60 * 1000;

type Storage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function recordVisit(storage: Storage, scope: string, now: number): boolean {
  return (elapsedSinceVisit(storage, scope, now) ?? 0) >= ABSENCE;
}

function elapsedSinceVisit(storage: Storage, scope: string, now: number): number | null {
  if (!scope) return null;
  try {
    const previous = storage.getItem(VISIT_KEY);
    // Consume this return even if Home has nothing to suggest, or a deep link takes priority.
    const current = JSON.stringify({ scope, at: now });
    storage.setItem(VISIT_KEY, current);
    if (!previous || storage.getItem(VISIT_KEY) !== current) return null;
    const visit = JSON.parse(previous) as { scope?: unknown; at?: unknown } | null;
    const at = visit?.at;
    return visit?.scope === scope && typeof at === 'number' && Number.isSafeInteger(at) && at > 0 && at <= now ? now - at : null;
  } catch {
    // A blocked write would let the same visit qualify again.
    return null;
  }
}

// Use the local calendar, including across daylight saving and year boundaries.
function localMonday(now: number) {
  const date = new Date(now);
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() - (date.getDay() + 6) % 7))
    .toISOString().slice(0, 10);
}

// SecureStore permits only letters, digits, dot, dash and underscore. Escape the
// server part too, so different self-hosted instances never share a weekly limit.
function weeklyKey(scope: string) {
  return 'wondermoney.review.week.' + scope.replace(/[^a-zA-Z0-9.-]/g, c => '_' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export type WeeklyReview = 'pending' | 'shown' | null;

// The summary applies per-account write access on the server. Also withdraw on
// local access loss or a bank incident, even before the next summary arrives.
export function canPromoteReview(role: string | null | undefined, accounts: readonly {
  myAccess?: string;
  closed?: boolean;
  bankUnavailableSince?: string | null;
  syncStatus?: { staleness: string } | null;
}[] | undefined) {
  return (role === 'owner' || role === 'admin' || role === 'member') &&
    !!accounts?.some(a => !a.closed && (a.myAccess === 'owner' || a.myAccess === 'write')) &&
    !accounts.some(a => !a.closed && (a.bankUnavailableSince || (a.syncStatus && a.syncStatus.staleness !== 'fresh')));
}

export type ReviewAction = 'shown' | 'dismissed' | 'clicked' | 'completed';
export type VisitRoute = 'home' | 'review' | 'other';

/** Lives only in the signed-in shell. A successful review counts once, on the linked screen. */
export class ReturnVisit {
  private route: VisitRoute | null = null;
  private weekly: WeeklyReview = null;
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

  weeklySnapshot = () => this.weekly;

  // A candidate still waiting for permissions or recovery must not displace the ordinary row.
  promotedSnapshot = () => this.weekly === 'shown' || (this.offeredAt !== null && this.shown);

  private offer(at: number | null, weekly: WeeklyReview = null) {
    this.weekly = weekly;
    this.offeredAt = at;
    this.listeners.forEach((listener) => listener());
  }

  open(route: VisitRoute, now = Date.now()) {
    if (this.route === route) return;
    const arriving = this.route === null;
    this.route = route;
    this.shown = false;
    if (route !== 'review') this.following = false;
    const elapsed = elapsedSinceVisit(this.storage, this.scope, now);
    if (!arriving || route !== 'home' || elapsed === null) return this.offer(null);
    if (elapsed >= ABSENCE) {
      // A catch-up owns the week, even if dismissed before backgrounding.
      this.available(now, true);
      return this.offer(now);
    }
    this.offer(null, this.available(now, false) ? 'pending' : null);
  }

  private available(now: number, claim: boolean) {
    try {
      const key = weeklyKey(this.scope);
      const week = localMonday(now);
      const previous = this.storage.getItem(key);
      if (previous !== null) {
        const date = new Date(previous);
        if (!Number.isFinite(date.getTime()) || date.getUTCDay() !== 1 ||
          date.toISOString().slice(0, 10) !== previous || previous >= week) return false;
      }
      if (!claim) return true;
      this.storage.setItem(key, week);
      return this.storage.getItem(key) === week;
    } catch {
      return false;
    }
  }

  /** Only after Home confirms a fresh action. Recheck in case another tab got there first. */
  claimWeekly(now = Date.now()) {
    if (this.weekly !== 'pending') return;
    this.offer(null, this.available(now, true) ? 'shown' : null);
  }

  close() {
    this.route = null;
    this.following = false;
    this.offer(null);
  }

  show() {
    if (!this.offeredAt || this.shown) return;
    this.shown = true;
    this.listeners.forEach((listener) => listener());
    this.track('shown');
  }

  stop(action?: 'clicked' | 'dismissed') {
    if (this.weekly) return this.offer(null);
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
