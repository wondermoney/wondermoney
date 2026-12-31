/**
 * How web and mobile read some of the API's portfolio answers, so both say the same thing.
 *
 * This module has no dependencies so web and mobile can import it directly
 * (`@wondermoney/shared/portfolio-figures`).
 */

/** Points either way of the target that still count as on it. */
const ON_TARGET_POINTS = 2;
/** Points either way past which an asset class is named over or underweight. */
const OFF_TARGET_POINTS = 5;

/** `near` is off the target, but not far enough to be called over or underweight. */
export type AllocationDriftStatus = 'near' | 'on-target' | 'overweight' | 'underweight';

/** Where an asset class stands against its target, from its drift in percentage points (current less target). */
export function allocationDriftStatus(driftPts: number): AllocationDriftStatus {
  const distance = Math.abs(driftPts);
  if (distance <= ON_TARGET_POINTS) return 'on-target';
  if (distance <= OFF_TARGET_POINTS) return 'near';
  return driftPts > 0 ? 'overweight' : 'underweight';
}

/**
 * What the sentence under the targets is about: the classes called underweight, the furthest below
 * its target first, or `several` when there are too many to name.
 */
export type AllocationGuidance =
  | { readonly kind: 'one'; readonly assetClass: string }
  | { readonly kind: 'two'; readonly first: string; readonly second: string }
  | { readonly kind: 'several' };

/** Null while no class is underweight. The words are the caller's: they state facts, never advice. */
export function allocationGuidance(rows: readonly { readonly assetClass: string; readonly driftPts: number }[]): AllocationGuidance | null {
  const [first, second, third] = rows
    .filter(({ driftPts }) => allocationDriftStatus(driftPts) === 'underweight')
    .sort((a, b) => a.driftPts - b.driftPts);
  if (!first) return null;
  if (third) return { kind: 'several' };
  return second ? { kind: 'two', first: first.assetClass, second: second.assetClass } : { kind: 'one', assetClass: first.assetClass };
}

/**
 * Whether the server has a source of dividends, from the features it describes itself with. Without
 * one it answers the calendar with an empty list, which would read as "none scheduled". An older
 * server says only whether it has market data at all.
 */
export function hasDividendSource({ marketData, marketDataCapabilities }: { readonly marketData: boolean; readonly marketDataCapabilities?: readonly string[] | null }): boolean {
  return marketData && (marketDataCapabilities?.includes('dividends') ?? true);
}

/** How many scheduled dividends a page lists. */
const UPCOMING_DIVIDENDS_SHOWN = 10;

/**
 * The scheduled dividends still to come, soonest first, of the ones the portfolio calendar lists.
 * `date` is a calendar day (`YYYY-MM-DD`); one paid today (in UTC) is still to come.
 */
export function upcomingDividends<Event extends { readonly date: string }>(events: readonly Event[], now: Date = new Date()): Event[] {
  const today = now.toISOString().slice(0, 10);
  return events
    .filter((event) => event.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, UPCOMING_DIVIDENDS_SHOWN);
}
